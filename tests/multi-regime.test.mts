// The multi-regime engine (v2):
//   - REVERSAL / TRANSITION detection, regime confidence (a count, not a probability), causality;
//   - range trading: false breakouts, genuine breakouts switch the range off, no mid-range entries;
//   - PRE-SIGNALS: early → confirmed / invalidated, never a BUY or SELL by themselves, no look-ahead;
//   - the engine's book: loss guard, no hedging, at most 2 open, exits known only when they happened,
//     and the live evaluation signals exactly what the backtest replay signals.
// Run: npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ChartTimeframe } from "../lib/candles.ts";
import { guardAt, runBook, toBookEntry, type BookEntry } from "../lib/signal/multi/book.ts";
import { GUARD_CONFIG, MODULES } from "../lib/signal/multi/config.ts";
import { buildContext } from "../lib/signal/multi/context.ts";
import { decide, qualityTier } from "../lib/signal/multi/decide.ts";
import { earlySetups } from "../lib/signal/multi/early.ts";
import { annotate } from "../lib/signal/multi/filters.ts";
import { evaluateMulti, lookbackFor, prepareCharts, scanModule } from "../lib/signal/multi/evaluate.ts";
import { confidenceAt, regimeSeries } from "../lib/signal/multi/regime.ts";
import { historicalCandidates, replayBook, simulateAll } from "../lib/signal/multi/backtest.ts";
import type { Bars, Candidate, StrategyId, StrategySetup } from "../lib/signal/multi/types.ts";
import type { Candle } from "../lib/types.ts";
import { Tape, flipBars } from "./fixtures/bars.mts";
import { syntheticMarket } from "./fixtures/market.mts";

const END = Date.parse("2026-12-02T15:07:00Z") / 1000;
const truncate = (bars: Bars, cutSec: number): Bars =>
  Object.fromEntries(Object.entries(bars).map(([tf, b]) => [tf, b!.filter((c) => c.time < cutSec)])) as Bars;

/** A steady uptrend whose structure then breaks down hard. */
const trendThenBreak = () => {
  const t = new Tape().flat(60, 4000, 2, 0.8).drift(120, 1.2, 2.5);
  return t.drift(6, -1.5, 3).drift(6, 1.2, 3).drift(14, -2.2, 3.5);
};

describe("regime v2: reversal / transition and confidence", () => {
  it("an uptrend broken below its last confirmed swing low becomes REVERSAL with the new direction (down)", () => {
    const t = trendThenBreak();
    const s = regimeSeries(buildContext(t.bars, "long"), t.bars.length);
    const n = t.bars.length;
    const before = s.regime.slice(150, 190);
    assert.ok(before.every((r) => r === "trending"), "trending before the break");
    const rev = s.regime.findIndex((r, i) => i > 190 && r === "reversal");
    assert.ok(rev > 0, "a reversal is read after the break");
    assert.equal(s.dir[rev], -1);
    // The confirmed regime never flips straight from up-trend to a down-trend without the transition.
    assert.ok(!s.regime.slice(190, n).some((r, k) => r === "trending" && s.dir[190 + k] === -1 && s.regime.slice(190, 190 + k).every((x) => x === "trending")));
  });

  it("mirrors: a downtrend broken above its last swing high is a REVERSAL up", () => {
    const t = trendThenBreak();
    const bars = flipBars(t.bars);
    const s = regimeSeries(buildContext(bars, "long"), bars.length);
    const rev = s.regime.findIndex((r, i) => i > 190 && r === "reversal");
    assert.ok(rev > 0);
    assert.equal(s.dir[rev], 1);
  });

  it("confidence is a count of the regime's own readings (met / total), high only when most agree and it has held", () => {
    const t = new Tape().flat(60, 4000, 2, 0.8).drift(150, 1.2, 2.5);
    const s = regimeSeries(buildContext(t.bars, "long"), t.bars.length);
    const c = confidenceAt(s, t.bars.length - 1);
    assert.equal(s.regime[t.bars.length - 1], "trending");
    assert.equal(c.level, "high");
    assert.ok(c.met >= 0.75 * c.total && c.total === c.items.length);
    assert.ok(c.items.every((it) => typeof it.text === "string" && it.text.length > 0));
  });

  it("no look-ahead: the regime, direction and confidence of past bars don't change when later bars arrive", () => {
    const full = trendThenBreak().bars;
    const a = regimeSeries(buildContext(full, "long"), full.length);
    for (const cut of [150, 185, 195, 200]) {
      const b = regimeSeries(buildContext(full.slice(0, cut), "long"), cut);
      for (let i = 0; i < cut; i++) {
        assert.equal(b.regime[i], a.regime[i], `regime at ${i} (cut ${cut})`);
        assert.equal(b.dir[i], a.dir[i], `dir at ${i}`);
        assert.equal(b.met[i], a.met[i], `met at ${i}`);
      }
    }
  });

  it("on synthetic markets, every regime but UNCLEAR is used and REVERSAL appears", () => {
    const seen = new Set<string>();
    for (const seed of [11, 23, 37]) {
      const charts = prepareCharts(syntheticMarket(seed, END), END);
      for (const c of Object.values(charts)) for (let i = 0; i < c!.closed; i++) seen.add(c!.regime.regime[i]);
    }
    for (const r of ["trending", "ranging", "reversal", "high-volatility"]) assert.ok(seen.has(r), `${r} never read`);
  });
});

describe("range trading", () => {
  /** A clean sine range ~3996–4004 ending near support. */
  const range = () => {
    const t = new Tape();
    for (let k = 0; k <= 135; k++) {
      const c = 4000 + 4 * Math.sin((2 * Math.PI * k) / 20);
      const o = 4000 + 4 * Math.sin((2 * Math.PI * (k - 1)) / 20);
      t.add(o, Math.max(o, c) + 0.4, Math.min(o, c) - 0.4, c);
    }
    return t;
  };
  const scanMr = (bars: Candle[], now: number) => scanModule("mean-reversion", "15m", prepareCharts({ "15m": bars }, now), 0.3, 60);

  it("a shallow false breakout below support that closes straight back inside is a BUY toward the far side", () => {
    const t = range();
    t.add(3996.2, 3996.4, 3994.6, 3995.0).add(3995.0, 3995.2, 3994.2, 3994.7); // closes just under support
    t.add(3994.7, 3997.3, 3994.5, 3997.1); // back inside, closing near its high
    const c = scanMr(t.forming(), t.now).candidates.filter((x) => x.index === t.bars.length - 1);
    assert.equal(c.length, 1);
    const s = c[0].setup;
    assert.equal(s.direction, "BUY");
    assert.ok(s.confirmations.some((k) => /False breakout/.test(k.text)));
    assert.ok(s.stopLoss < 3994.2, "stop beyond the excursion's low");
    assert.ok(s.takeProfit > 4002, "target the other side of the range");
    assert.ok(s.rangePosition !== undefined && s.rangePosition <= 0.35, "entry near the edge");
  });

  it("mirrors for a SELL at resistance", () => {
    const t = range();
    t.add(3996.2, 3996.4, 3994.6, 3995.0).add(3995.0, 3995.2, 3994.2, 3994.7).add(3994.7, 3997.3, 3994.5, 3997.1);
    const bars = flipBars(t.forming());
    const c = scanMr(bars, t.now).candidates.filter((x) => x.index === t.bars.length - 1);
    assert.equal(c.length, 1);
    assert.equal(c[0].setup.direction, "SELL");
  });

  it("a range BUY from the middle of the range is rejected by validation (no edge there)", () => {
    const s = setup({ strategy: "mean-reversion", variant: "reversal", regime: "ranging", regimeDir: 0, rangePosition: 0.55 });
    const d = decide([s], 0.3);
    assert.equal(d.verdict, "WAIT");
    assert.ok(d.rejected[0].reasons.some((r) => /not in the middle/.test(r)));
    assert.equal(decide([{ ...s, rangePosition: 0.2 }], 0.3).verdict, "BUY");
  });
});

const T = Date.parse("2026-12-02T10:00:00Z") / 1000;
function setup(over: Partial<StrategySetup> = {}): StrategySetup {
  return {
    id: `${over.strategy ?? "fvg"}:${over.tf ?? "15m"}:${over.variant ?? "continuation"}:${over.side ?? "long"}:${over.triggerBarTime ?? T}`,
    strategy: "fvg",
    name: "Fair Value Gap",
    variant: "continuation",
    side: "long",
    direction: (over.side ?? "long") === "long" ? "BUY" : "SELL",
    regime: "trending",
    regimeDir: (over.side ?? "long") === "long" ? 1 : -1,
    regimeConfidence: "high",
    tf: "15m",
    triggeredAt: new Date((T + 900) * 1000).toISOString(),
    triggerBarTime: T,
    entry: 4000,
    stopLoss: (over.side ?? "long") === "long" ? 3995 : 4005,
    takeProfit: (over.side ?? "long") === "long" ? 4013 : 3987,
    risk: 5,
    rewardToRisk: 2.6,
    netRewardToRisk: 2.4,
    atr: 3,
    triggerBarRange: 3,
    confirmations: [{ key: `k1:${over.side ?? "long"}`, text: "a" }, { key: `k2:${over.side ?? "long"}`, text: "b" }, { key: `k3:${over.side ?? "long"}`, text: "c" }],
    invalidation: "",
    explanation: "",
    sources: [],
    management: { breakEvenAtR: 1, partialShare: null, partialAtR: null, trailAtr: null },
    ...over,
  } as StrategySetup;
}

describe("decision v2: quality tiers and conflicts", () => {
  it("tiers are ordinal labels from explicit criteria (A needs regime, confidence, 3 confirmations, net 2:1)", () => {
    assert.equal(qualityTier(setup()).tier, "A");
    assert.equal(qualityTier(setup({ regimeConfidence: "low" })).tier, "B");
    assert.equal(qualityTier(setup({ confirmations: [{ key: "x", text: "x" }] })).tier, "C");
  });

  it("same chart: a tier-A BUY with its trend beats a tier-C SELL; two comparable sides WAIT", () => {
    const buyA = setup();
    const sellC = setup({ side: "short", strategy: "liquidity-sweep", variant: "continuation", regime: "trending", regimeDir: 1, confirmations: [{ key: "s", text: "s" }] });
    // The SELL is against the 15m uptrend, so routing removes it: give it its own (downtrend) chart reading.
    const d1 = decide([buyA, { ...sellC, regimeDir: -1 }], 0.3);
    assert.equal(d1.verdict, "BUY");
    assert.match(d1.conflicts!.resolution, /tier A/);
    const sellA = setup({ side: "short", strategy: "liquidity-sweep", variant: "continuation", regimeDir: -1 });
    assert.equal(decide([buyA, sellA], 0.3).verdict, "WAIT");
  });

  it("the loss guard forces WAIT and no signals, whatever the setups", () => {
    const guard = { blocked: true, reason: "3R lost today", todayR: -3, lossStreak: 3, limits: { maxDailyLossR: 3, maxConsecutiveLosses: 4 } };
    const d = decide([setup()], 0.3, { guard });
    assert.equal(d.verdict, "WAIT");
    assert.equal(d.signals.length, 0);
    assert.match(d.reasons[0], /Risk guard/);
  });
});

/** A candidate whose result is fixed in advance (for book tests). */
function entry(over: Partial<StrategySetup>, at: number, exitAt: number, resultR: number | null): BookEntry {
  const s = setup({ triggerBarTime: at - 900, triggeredAt: new Date(at * 1000).toISOString(), ...over });
  const c: Candidate = { setup: s, index: 0, doneAt: Infinity, outcome: null };
  return { tf: s.tf, candidate: c, at, exitAt, resultR };
}

describe("the engine's book (live = backtest)", () => {
  it("after 3R of losses closed today, no new signal until the next UTC day", () => {
    const day = Date.parse("2026-12-02T00:00:00Z") / 1000;
    // London hours (the Asian session blocks trend signals).
    const losses = [9, 10, 11].map((h, k) => entry({ id: `l${k + 1}`, triggerBarTime: day + h * 3600 }, day + h * 3600, day + h * 3600 + 1800, -1.02));
    const later = entry({ id: "later", triggerBarTime: day + 14 * 3600 }, day + 14 * 3600, Infinity, null);
    const tomorrow = entry({ id: "tomorrow", triggerBarTime: day + 86400 + 9 * 3600 }, day + 86400 + 9 * 3600, Infinity, null);
    const book = runBook([...losses, later, tomorrow], 0.3);
    const ids = book.taken.map((x) => x.candidate.setup.id);
    assert.deepEqual(ids, ["l1", "l2", "l3", "tomorrow"]);
    assert.ok(book.skipped.some((k) => k.id === "later" && /lost today/.test(k.reason)));
  });

  it("a losing streak pauses signals for the cooldown", () => {
    const t0 = Date.parse("2026-12-01T00:00:00Z") / 1000;
    // As many losses in a row as the limit, two a day (never 3R in one day).
    const n = GUARD_CONFIG.maxConsecutiveLosses;
    const hours = Array.from({ length: n }, (_, k) => Math.floor(k / 2) * 24 + (k % 2) * 10);
    const ls = hours.map((h, k) => entry({ id: `s${k}`, triggerBarTime: t0 + h * 3600 }, t0 + h * 3600, t0 + h * 3600 + 900, -1.02));
    const last = hours[n - 1];
    assert.equal(guardAt(ls.slice(0, n - 1), t0 + (last + 1) * 3600).blocked, false, "one loss short of the limit: not blocked");
    const g = guardAt(ls, t0 + (last + 1) * 3600);
    assert.equal(g.lossStreak, n);
    assert.equal(g.blocked, true);
    assert.equal(guardAt(ls, t0 + last * 3600 + 900 + GUARD_CONFIG.streakCooldownHours * 3600).blocked, false);
  });

  it("a result only counts once its exit bar has closed (no look-ahead in the guard)", () => {
    const day = Date.parse("2026-12-02T00:00:00Z") / 1000;
    const big = entry({ id: "big" }, day + 3600, day + 7200, -3.5);
    assert.equal(guardAt([big], day + 7199).blocked, false);
    assert.equal(guardAt([big], day + 7200).blocked, true);
  });

  it("never hedges: a SELL while a BUY signal is open isn't signalled; at most GUARD_CONFIG.maxOpenTrades open", () => {
    const t0 = Date.parse("2026-12-02T08:00:00Z") / 1000;
    const buy = entry({ id: "b1", tf: "1H" }, t0, Infinity, null);
    const sell = entry({ id: "s1", side: "short", tf: "4H", regimeDir: -1 }, t0 + 3600, Infinity, null);
    const book = runBook([buy, sell], 0.3);
    assert.deepEqual(book.taken.map((x) => x.candidate.setup.id), ["b1"]);
    const many = Array.from({ length: GUARD_CONFIG.maxOpenTrades + 1 }, (_, k) => k).map((k) => entry({ id: `m${k}`, tf: "15m", triggerBarTime: t0 + k * 7200 }, t0 + k * 7200 + 900, Infinity, null));
    assert.equal(runBook(many, 0.3).taken.length, GUARD_CONFIG.maxOpenTrades);
  });

  it("the live evaluation signals exactly what the backtest replay signals on the same bars", () => {
    for (const seed of [11, 41]) {
      const bars = syntheticMarket(seed, END);
      const now = new Date(END * 1000);
      const live = evaluateMulti({ bars, now, spread: 0.3 });
      // The backtest path: every module's candidates over the same lookback, replayed through the book.
      const charts = prepareCharts(bars, END);
      const sims = (Object.keys(MODULES) as StrategyId[]).flatMap((s) =>
        MODULES[s].timeframes.flatMap((tf: ChartTimeframe) => {
          const chart = charts[tf];
          if (!chart) return [];
          return scanModule(s, tf, charts, 0.3, chart.closed - lookbackFor(tf)).candidates.map((candidate) => ({ tf, candidate: annotate(candidate, tf, charts), trade: null }));
        }),
      );
      const taken = replayBook(sims, charts, 0.3);
      const open = taken.filter((x) => toBookEntry(x.tf, x.candidate, charts[x.tf]!.bars).exitAt > END).map((x) => x.candidate.setup.id).sort();
      assert.deepEqual(live.tracked.map((x) => x.setup.id).sort(), open, `seed ${seed}`);
      void historicalCandidates;
      void simulateAll;
    }
  });
});

describe("PRE-SIGNALS (watchlist)", () => {
  it("never change the verdict: the decision is the same with or without the watchlist", () => {
    for (const seed of [11, 23, 37, 41]) {
      const st = evaluateMulti({ bars: syntheticMarket(seed, END), now: new Date(END * 1000), spread: 0.3 });
      for (const e of st.watchlist) {
        assert.ok(e.status === "early" || e.status === "confirmed" || e.status === "invalidated");
        if (e.status === "confirmed") assert.ok(e.confirmedBy, "a confirmed item names the setup that confirmed it");
      }
      // The verdict comes from the book only.
      const fromBook = st.tracked[0]?.setup.direction ?? "WAIT";
      assert.equal(st.decision.verdict, fromBook);
    }
  });

  it("a compression watch appears in a squeeze, is two-sided (no BUY/SELL), and confirms only on a module's trigger", () => {
    const t = new Tape(3600).flat(100, 4000, 2.5, 1.2).flat(40, 4000, 0.4, 0.1);
    const charts = prepareCharts({ "1H": t.forming() }, t.now);
    const list = earlySetups(charts, [], []);
    const comp = list.find((e) => e.kind === "compression");
    assert.ok(comp, JSON.stringify(list.map((e) => e.kind)));
    assert.equal(comp!.side, null);
    assert.equal(comp!.status, "early");
    const last = charts["1H"]!.closed - 1;
    const confirmed = earlySetups(charts, [], [{ tf: "1H", strategy: "volatility-expansion", side: "long", index: last, id: "volatility-expansion:1H:expansion:long:1" }]);
    assert.equal(confirmed.find((e) => e.kind === "compression")?.status, "confirmed");
  });

  it("no look-ahead: at a given moment the watchlist, verdict, open signals and guard are the same whether or not later bars exist", () => {
    for (const seed of [11, 37, 59]) {
      const full = syntheticMarket(seed, END);
      for (const back of [86400, 2 * 86400 + 5400]) {
        const cut = Math.floor((END - back) / 900) * 900 + 7;
        // a: only the bars that existed then. b: the same clock, but every later bar in the arrays.
        const a = evaluateMulti({ bars: truncate(full, cut), now: new Date(cut * 1000), spread: 0.3 });
        const b = evaluateMulti({ bars: full, now: new Date(cut * 1000), spread: 0.3 });
        assert.deepEqual(b.watchlist, a.watchlist, `seed ${seed}: watchlist`);
        assert.equal(b.decision.verdict, a.decision.verdict, `seed ${seed}: verdict`);
        assert.deepEqual(b.tracked.map((x) => x.setup.id), a.tracked.map((x) => x.setup.id), `seed ${seed}: open signals`);
        assert.deepEqual(b.guard, a.guard, `seed ${seed}: guard`);
        assert.deepEqual(b.regimes.map((r) => [r.tf, r.regime, r.confidence.met]), a.regimes.map((r) => [r.tf, r.regime, r.confidence.met]));
        for (const e of a.watchlist) assert.ok(Date.parse(e.since) <= cut * 1000);
      }
    }
  });
});
