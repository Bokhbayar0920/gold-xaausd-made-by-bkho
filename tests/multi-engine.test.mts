// The multi-strategy engine as a whole:
//   - no look-ahead: every module and the regime detector give exactly the same answers for the
//     past when the future bars are cut off (prefix invariance on synthetic markets);
//   - regime detection (trend, range, shock, hysteresis);
//   - routing, validation, same-move de-duplication and BUY/SELL conflict resolution;
//   - the Strict Trend engine is unchanged (golden snapshot taken before this layer existed).
// Run: npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../lib/candles.ts";
import { MODULES } from "../lib/signal/multi/config.ts";
import { decide } from "../lib/signal/multi/decide.ts";
import { evaluateMulti, prepareCharts, scanModule } from "../lib/signal/multi/evaluate.ts";
import { regimeSeries } from "../lib/signal/multi/regime.ts";
import { buildContext } from "../lib/signal/multi/context.ts";
import type { Regime, StrategyId, StrategySetup } from "../lib/signal/multi/types.ts";
import type { Bars } from "../lib/signal/multi/types.ts";
import { DIRECTION_TIMEFRAME, TRADE_TIMEFRAMES, scanTimeframe } from "../lib/signal/setups/engine.ts";
import { Tape } from "./fixtures/bars.mts";
import { syntheticMarket } from "./fixtures/market.mts";
import { GOLDEN_END, GOLDEN_SEEDS, strictSnapshot } from "./fixtures/make-strict-golden.mts";

const END = Date.parse("2026-12-02T15:07:00Z") / 1000;

/** Every chart cut at `cutSec`: bars that opened before it, plus nothing after (the clock is cutSec). */
const truncate = (bars: Bars, cutSec: number): Bars =>
  Object.fromEntries(Object.entries(bars).map(([tf, b]) => [tf, b!.filter((c) => c.time < cutSec)])) as Bars;

const signature = (s: StrategySetup) => `${s.id}|${s.entry}|${s.stopLoss}|${s.takeProfit}|${s.regime}|${s.confirmations.map((c) => c.key).join(",")}`;

describe("no look-ahead (prefix invariance)", () => {
  for (const seed of [11, 37, 59]) {
    it(`seed ${seed}: setups before a cut are identical with or without the later bars, for every module and chart`, () => {
      const full = syntheticMarket(seed, END);
      const fullCharts = prepareCharts(full, END);
      // Cut 2 days before the end, at a 15-minute boundary.
      const cut = Math.floor((END - 2 * 86400) / 900) * 900;
      const cutCharts = prepareCharts(truncate(full, cut), cut);
      let compared = 0;
      for (const [id, cfg] of Object.entries(MODULES) as [StrategyId, (typeof MODULES)[StrategyId]][]) {
        for (const tf of cfg.timeframes) {
          const a = fullCharts[tf];
          const b = cutCharts[tf];
          if (!a || !b) continue;
          const before = (s: StrategySetup) => s.triggerBarTime + TIMEFRAME_SECONDS[tf] <= cut;
          const fromFull = scanModule(id, tf, fullCharts, 0.3, 60).candidates.map((c) => c.setup).filter(before).map(signature).sort();
          const fromCut = scanModule(id, tf, cutCharts, 0.3, 60).candidates.map((c) => c.setup).map(signature).sort();
          assert.deepEqual(fromCut, fromFull, `${id} ${tf}`);
          compared += fromCut.length;
        }
      }
      assert.ok(compared > 0, "the markets should produce setups to compare");
    });
  }

  it("the regime series for the past doesn't change when later bars arrive", () => {
    const full = syntheticMarket(23, END);
    for (const tf of ["5m", "15m", "1H"] as ChartTimeframe[]) {
      const bars = full[tf]!;
      const cut = bars.length - 200;
      const a = regimeSeries(buildContext(bars, "long"), bars.length - 1);
      const b = regimeSeries(buildContext(bars.slice(0, cut + 1), "long"), cut);
      assert.deepEqual(b.regime.slice(0, cut), a.regime.slice(0, cut), tf);
      assert.deepEqual(b.raw.slice(0, cut), a.raw.slice(0, cut), tf);
    }
  });
});

describe("regime detection", () => {
  const last = (t: Tape) => {
    const s = regimeSeries(buildContext(t.forming(), "long"), t.bars.length);
    return { s, i: t.bars.length - 1 };
  };

  it("a steady climb is TRENDING up", () => {
    const t = new Tape().flat(120, 4000).drift(80, 0.6);
    const { s, i } = last(t);
    assert.equal(s.regime[i], "trending");
    assert.equal(s.dir[i], 1);
  });

  it("a steady fall is TRENDING down", () => {
    const t = new Tape().flat(120, 4000).drift(80, -0.6);
    const { s, i } = last(t);
    assert.equal(s.regime[i], "trending");
    assert.equal(s.dir[i], -1);
  });

  it("a long sideways market is RANGING", () => {
    const t = new Tape().flat(260, 4000, 2, 1.2);
    const { s, i } = last(t);
    assert.equal(s.regime[i], "ranging");
  });

  it("a shock bar switches to HIGH VOLATILITY at once (no confirmation wait) and holds it", () => {
    const t = new Tape().flat(200, 4000, 2, 1.2);
    t.add(4000, 4016, 3999.5, 4015);
    const { s, i } = last(t);
    assert.equal(s.raw[i], "high-volatility");
    assert.equal(s.regime[i], "high-volatility");
  });

  it("hysteresis: no confirmed regime (other than high volatility) lasts less than its confirmation period", () => {
    const full = syntheticMarket(41, END);
    for (const tf of ["5m", "15m", "1H"] as ChartTimeframe[]) {
      const bars = full[tf]!;
      const s = regimeSeries(buildContext(bars, "long"), bars.length - 1);
      let rawChanges = 0;
      let changes = 0;
      for (let i = 1; i < bars.length - 1; i++) {
        if (s.raw[i] !== s.raw[i - 1]) rawChanges++;
        if (s.regime[i] !== s.regime[i - 1]) changes++;
      }
      assert.ok(changes < rawChanges, `${tf}: confirmed ${changes} vs raw ${rawChanges}`);
      // A non-HV regime entered at bar i was the raw reading at i and at i−1 (2-bar confirmation).
      for (let i = 2; i < bars.length - 1; i++) {
        if (s.regime[i] !== s.regime[i - 1] && s.regime[i] !== "high-volatility" && s.regime[i - 1] !== "high-volatility") {
          assert.equal(s.raw[i], s.regime[i], `${tf} bar ${i}`);
          assert.equal(s.raw[i - 1], s.regime[i], `${tf} bar ${i}`);
        }
      }
    }
  });
});

/** A setup built by hand for the decision tests (defaults: a valid 15m FVG continuation BUY in an uptrend). */
function mk(over: Partial<StrategySetup> & { strategy?: StrategyId }): StrategySetup {
  const tf = over.tf ?? "15m";
  const t = over.triggerBarTime ?? Date.parse("2026-12-02T10:00:00Z") / 1000;
  const side = over.side ?? "long";
  const strategy = over.strategy ?? "fvg";
  const base: StrategySetup = {
    id: `${strategy}:${tf}:${over.variant ?? "continuation"}:${side}:${t}`,
    strategy,
    name: strategy,
    variant: "continuation",
    side,
    direction: side === "long" ? "BUY" : "SELL",
    regime: "trending",
    regimeDir: side === "long" ? 1 : -1,
    tf,
    triggeredAt: new Date((t + TIMEFRAME_SECONDS[tf]) * 1000).toISOString(),
    triggerBarTime: t,
    entry: side === "long" ? 4000 : 4000,
    stopLoss: side === "long" ? 3995 : 4005,
    takeProfit: side === "long" ? 4015 : 3985,
    risk: 5,
    rewardToRisk: 3,
    netRewardToRisk: 2.8,
    atr: 3,
    triggerBarRange: 4,
    confirmations: [{ key: `${strategy}-${tf}-${t}`, text: "test" }],
    invalidation: "",
    explanation: "",
    sources: [],
    management: { breakEvenAtR: 1, partialShare: null, partialAtR: null, trailAtr: null },
  };
  return { ...base, ...over, id: over.id ?? base.id, direction: (over.side ?? side) === "long" ? "BUY" : "SELL" };
}

describe("routing", () => {
  const route = (s: StrategySetup) => decide([s], 0.3);
  const cases: [string, Partial<StrategySetup> & { strategy: StrategyId }, boolean][] = [
    ["mean reversion in a trend: never", { strategy: "mean-reversion", variant: "reversal", regime: "trending" }, false],
    ["mean reversion in a range: yes", { strategy: "mean-reversion", variant: "reversal", regime: "ranging", regimeDir: 0 }, true],
    ["FVG continuation in an uptrend, BUY: yes", { strategy: "fvg", variant: "continuation", regime: "trending" }, true],
    ["FVG continuation in a DOWNtrend, BUY: no (against the trend)", { strategy: "fvg", variant: "continuation", regime: "trending", regimeDir: -1 }, false],
    ["liquidity-sweep reversal in a range: yes", { strategy: "liquidity-sweep", variant: "reversal", regime: "ranging", regimeDir: 0 }, true],
    ["liquidity-sweep reversal in a trend: no", { strategy: "liquidity-sweep", variant: "reversal", regime: "trending" }, false],
    ["Asian breakout in a breakout regime: yes", { strategy: "asian-range", variant: "breakout", regime: "breakout", regimeDir: 0 }, true],
    ["Asian breakout in a range: no", { strategy: "asian-range", variant: "breakout", regime: "ranging", regimeDir: 0 }, false],
    ["volatility expansion in high volatility: no", { strategy: "volatility-expansion", variant: "expansion", regime: "high-volatility", regimeDir: 0 }, false],
    ["anything in an unclear market: no", { strategy: "fvg", variant: "retest", regime: "unclear", regimeDir: 0 }, false],
    ["Strict Trend High 2 in a breakout regime: no (continuation patterns only)", { strategy: "strict-trend", variant: "trend", pattern: "high2-ema", regime: "breakout", regimeDir: 0 }, false],
    ["Strict Trend Flag in a breakout regime: yes", { strategy: "strict-trend", variant: "trend", pattern: "flag", regime: "breakout", regimeDir: 0 }, true],
  ];
  for (const [name, over, ok] of cases) {
    it(name, () => {
      const d = route(mk(over));
      assert.equal(d.verdict, ok ? "BUY" : "WAIT", JSON.stringify(d.rejected.map((r) => r.reasons)));
    });
  }
});

describe("validation", () => {
  const reasons = (over: Partial<StrategySetup>) => decide([mk(over)], 0.3).rejected[0]?.reasons.join(" ") ?? "";
  it("non-positive risk", () => assert.match(reasons({ stopLoss: 4000, risk: 0 }), /No positive risk/));
  it("spread over 15% of the risk", () => assert.match(reasons({ stopLoss: 3998.5, risk: 1.5, takeProfit: 4006 }), /Spread/));
  it("reward under 2:1", () => assert.match(reasons({ rewardToRisk: 1.8, netRewardToRisk: 1.7 }), /under 2:1/));
  it("reward under 1.5:1 after commission and slippage", () => assert.match(reasons({ rewardToRisk: 2.05, netRewardToRisk: 1.4 }), /commission and slippage/));
  it("triggered inside a news window (CPI 10 Dec 2026, 13:30 UTC)", () =>
    assert.match(reasons({ triggerBarTime: Date.parse("2026-12-10T13:15:00Z") / 1000, triggeredAt: "2026-12-10T13:30:00.000Z" }), /news window/));
  it("high volatility: a large trigger candle isn't an entry", () =>
    assert.match(reasons({ strategy: "strict-trend", variant: "trend", pattern: "flag", regime: "high-volatility", regimeDir: 0, triggerBarRange: 9, netRewardToRisk: 2.8 }), /large candle/));
});

describe("decision: same move, supporting evidence and conflicts", () => {
  it("two strategies on the same chart, side and move count ONCE: the higher-priority one leads, the other supports", () => {
    const t = Date.parse("2026-12-02T10:00:00Z") / 1000;
    const a = mk({ strategy: "fvg", triggerBarTime: t });
    const b = mk({ strategy: "liquidity-sweep", triggerBarTime: t + 900, variant: "continuation" });
    const d = decide([b, a], 0.3);
    assert.equal(d.verdict, "BUY");
    assert.equal(d.selected?.strategy, "fvg");
    assert.deepEqual(d.supporting.map((s) => s.strategy), ["liquidity-sweep"]);
    assert.equal(d.signals.length, 1, "one market move → one signal (one alert)");
    assert.ok(d.selected!.confirmations.some((c) => c.fromStrategy === "liquidity-sweep"));
  });

  it("the same confirmation key is never counted twice", () => {
    const t = Date.parse("2026-12-02T10:00:00Z") / 1000;
    const shared = { key: "htf-trend:1H:long", text: "1H trend agrees" };
    const a = mk({ strategy: "fvg", triggerBarTime: t, confirmations: [shared] });
    const b = mk({ strategy: "liquidity-sweep", triggerBarTime: t + 900, confirmations: [shared] });
    const d = decide([a, b], 0.3);
    assert.equal(d.selected!.confirmations.filter((c) => c.key === shared.key).length, 1);
  });

  it("BUY and SELL on the same chart: WAIT, with the conflict reported", () => {
    const d = decide([mk({ side: "long" }), mk({ side: "short", strategy: "liquidity-sweep", variant: "continuation" })], 0.3);
    assert.equal(d.verdict, "WAIT");
    assert.ok(d.conflicts && /Unresolved/.test(d.conflicts.resolution));
    assert.equal(d.signals.length, 0, "no alert while conflicted");
  });

  it("a trending higher-timeframe setup outranks an opposing lower-timeframe one", () => {
    const d = decide([mk({ side: "long", tf: "1H" }), mk({ side: "short", tf: "5m", strategy: "liquidity-sweep", variant: "continuation" })], 0.3);
    assert.equal(d.verdict, "BUY");
    assert.equal(d.selected?.tf, "1H");
    assert.ok(d.conflicts && /Resolved for BUY/.test(d.conflicts.resolution));
  });

  it("…but not when that higher chart isn't trending (WAIT)", () => {
    const d = decide(
      [mk({ side: "long", tf: "1H", strategy: "asian-range", variant: "breakout", regime: "breakout", regimeDir: 0 }), mk({ side: "short", tf: "5m", strategy: "liquidity-sweep", variant: "continuation" })],
      0.3,
    );
    assert.equal(d.verdict, "WAIT");
  });

  it("scores are not added up: three same-side setups on one move don't beat a single setup's rules", () => {
    const t = Date.parse("2026-12-02T10:00:00Z") / 1000;
    const many = [0, 1, 2].map((k) => mk({ strategy: (["fvg", "liquidity-sweep", "strict-trend"] as StrategyId[])[k], variant: k === 2 ? "trend" : "continuation", pattern: k === 2 ? "flag" : undefined, triggerBarTime: t + k * 900 }));
    const d = decide(many, 0.3);
    assert.equal(d.signals.length, 1);
    assert.equal(d.selected?.strategy, "strict-trend", "priority picks the leader, not a vote");
  });

  it("the same setup reported twice is counted once", () => {
    const s = mk({});
    assert.equal(decide([s, { ...s }], 0.3).signals.length, 1);
  });
});

describe("Strict Trend is unchanged", () => {
  it("scanTimeframe and evaluateSetups match the golden snapshot taken before the multi-strategy layer", () => {
    const golden = JSON.parse(readFileSync(new URL("./fixtures/strict-golden.json", import.meta.url), "utf8"));
    assert.deepEqual(JSON.parse(JSON.stringify(strictSnapshot())), golden);
  });

  it("the adapter reports exactly the engine's own setups and levels", () => {
    for (const seed of GOLDEN_SEEDS) {
      const bars = syntheticMarket(seed, GOLDEN_END);
      const charts = prepareCharts(bars, GOLDEN_END);
      for (const tf of [...new Set(Object.values(TRADE_TIMEFRAMES).flat())]) {
        const dirTf = DIRECTION_TIMEFRAME[tf]!;
        const engine = scanTimeframe(tf, bars[tf]!, dirTf, bars[dirTf]!, GOLDEN_END, 0.3).candidates;
        const adapted = scanModule("strict-trend", tf, charts, 0.3, 0).candidates;
        assert.deepEqual(
          adapted.map((c) => [c.setup.id, c.setup.entry, c.setup.stopLoss, c.setup.takeProfit, c.outcome]),
          engine.map((c) => [`strict-trend:${c.setup.id}`, Math.round(c.setup.levels.entry * 100) / 100, Math.round(c.setup.levels.stopLoss * 100) / 100, Math.round(c.setup.levels.takeProfit * 100) / 100, c.outcome]),
          `seed ${seed} ${tf}`,
        );
      }
    }
  });
});

describe("evaluation", () => {
  it("produces a regime for every chart with data, a status for every module, and a decision", () => {
    const st = evaluateMulti({ bars: syntheticMarket(41, END), now: new Date(END * 1000), spread: 0.3 });
    assert.equal(st.status, "ok");
    assert.equal(st.regimes.length, 8);
    assert.equal(st.modules.length, 6);
    assert.ok(["BUY", "SELL", "WAIT"].includes(st.decision.verdict));
    const regimes: Regime[] = ["trending", "ranging", "breakout", "high-volatility", "unclear"];
    for (const r of st.regimes) assert.ok(regimes.includes(r.regime));
    assert.equal(st.live, false, "shadow mode by default");
  });

  it("a disabled module is neither scanned nor counted", () => {
    const flags = { enabled: { "strict-trend": true, fvg: false, "liquidity-sweep": true, "asian-range": true, "mean-reversion": true, "volatility-expansion": true }, alerts: { "strict-trend": false, fvg: false, "liquidity-sweep": false, "asian-range": false, "mean-reversion": false, "volatility-expansion": false }, live: false };
    const st = evaluateMulti({ bars: syntheticMarket(41, END), now: new Date(END * 1000), spread: 0.3, flags });
    assert.equal(st.modules.find((m) => m.strategy === "fvg")?.state, "disabled");
    assert.ok(!st.zones.some((z) => z.strategy === "fvg"));
    assert.ok(![...st.decision.signals, ...st.decision.rejected.map((r) => r.setup)].some((s) => s.strategy === "fvg"));
  });
});
