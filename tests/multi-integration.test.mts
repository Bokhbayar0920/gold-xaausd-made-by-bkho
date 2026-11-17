// The multi-strategy layer wired into the app:
//   - Free never receives its prices, zones, confirmations or per-timeframe readings;
//   - the Telegram message carries every required field (and escapes HTML);
//   - module switches from the environment;
//   - the background job alerts new-strategy signals ONLY for switched-on modules (none by default),
//     never on non-MT5 data, never stale or under 2:1, and never Strict Trend twice.
// Run: npm test
import assert from "node:assert/strict";
import { register } from "node:module";
import { before, describe, it } from "node:test";
import { strategyTelegramMessage } from "../lib/alerts.ts";
import { VALIDATED_FOR_ALERTS } from "../lib/signal/multi/config.ts";
import { evaluateMulti } from "../lib/signal/multi/evaluate.ts";
import { toPreviewMulti } from "../lib/signal/redact.ts";
import type { MultiState, StrategySetup } from "../lib/signal/multi/types.ts";
import { syntheticMarket } from "./fixtures/market.mts";

register("./stubs/security-hook.mjs", import.meta.url);
process.env.CRON_SECRET = "c".repeat(40);

const END = Date.parse("2026-12-02T15:07:00Z") / 1000;

function stateWithSelection(): MultiState {
  for (const seed of [41, 11, 73, 23, 37]) {
    const st = evaluateMulti({ bars: syntheticMarket(seed, END), now: new Date(END * 1000), spread: 0.3 });
    if (st.decision.selected) return st;
  }
  throw new Error("no synthetic market produced a selected setup");
}

describe("Free view of the multi-strategy state", () => {
  it("carries no price, zone level, confirmation text or per-timeframe reading", () => {
    const st = stateWithSelection();
    const preview = toPreviewMulti(st);
    const json = JSON.stringify(preview);
    const sel = st.decision.selected!;
    for (const v of [sel.entry, sel.stopLoss, sel.takeProfit]) assert.ok(!json.includes(String(v)), `${v} leaked`);
    for (const z of st.zones) assert.ok(!json.includes(`"low":${z.low}`) && !json.includes(`"high":${z.high}`));
    for (const c of sel.confirmations) assert.ok(!json.includes(c.text), "confirmation text leaked");
    assert.ok(!/ADX|ATR \d|slope/.test(json), "per-timeframe readings leaked");
    assert.equal(preview.decision.verdict, st.decision.verdict);
    assert.equal(preview.decision.selected?.strategy, sel.strategy, "which strategy produced it stays visible");
    assert.equal(preview.decision.selected?.confirmationCount, sel.confirmations.length);
    assert.equal(preview.locked, true);
  });
});

describe("Telegram message for a strategy setup", () => {
  const s = {
    id: "fvg:15m:continuation:long:1764666000",
    strategy: "fvg",
    name: "Fair Value Gap",
    variant: "continuation",
    side: "long",
    direction: "BUY",
    regime: "trending",
    regimeDir: 1,
    tf: "15m",
    triggeredAt: "2026-12-02T09:15:00.000Z",
    triggerBarTime: 1764666000,
    entry: 4123.45,
    stopLoss: 4115.1,
    takeProfit: 4145.2,
    risk: 8.35,
    rewardToRisk: 2.6,
    netRewardToRisk: 2.5,
    atr: 3,
    triggerBarRange: 4,
    confirmations: [{ key: "k", text: "Price returned into the gap <& held>" }],
    invalidation: "",
    explanation: "",
    sources: [],
    management: { breakEvenAtR: 1, partialShare: null, partialAtR: null, trailAtr: null },
  } as StrategySetup;

  it("has XAUUSD, BUY, the strategy, regime, timeframe, entry, SL, TP, R:R, reasons, trigger time and the footer", () => {
    const msg = strategyTelegramMessage(s, "en");
    for (const part of ["XAUUSD BUY", "Fair Value Gap", "Trending", "15m", "4,123.45", "4,115.1", "4,145.2", "2.6 : 1", "2026-12-02", "09:15 UTC", "not financial advice"]) {
      assert.ok(msg.includes(part), `missing "${part}" in:\n${msg}`);
    }
    assert.ok(msg.includes("&lt;&amp; held&gt;"), "confirmation text is HTML-escaped");
  });

  it("is localized (Mongolian labels)", () => {
    const msg = strategyTelegramMessage(s, "mn");
    assert.ok(msg.includes("Трендтэй") && msg.includes("Цагийн хүрээ"));
  });
});

describe("module switches from the environment", () => {
  it("defaults: every module on, no new-strategy alerts, shadow mode", async () => {
    const { strategyFlags } = await import("../lib/server/strategy-flags.ts");
    const f = strategyFlags({});
    assert.ok(Object.values(f.enabled).every(Boolean));
    assert.ok(Object.values(f.alerts).every((a) => a === false));
    assert.equal(f.live, false);
  });

  it("STRATEGY_ALERTS alone can't switch a new module's alerts on: no module is validated (VALIDATED_FOR_ALERTS is empty)", async () => {
    const { strategyFlags } = await import("../lib/server/strategy-flags.ts");
    assert.deepEqual(VALIDATED_FOR_ALERTS, [], "no module has passed validation");
    const f = strategyFlags({ STRATEGY_ALERTS: "fvg,liquidity-sweep,asian-range,mean-reversion,volatility-expansion" });
    assert.ok(Object.values(f.alerts).every((a) => a === false));
  });

  it("once a module is validated: STRATEGIES_DISABLED, STRATEGY_ALERTS and MULTI_LIVE override it; Strict Trend never alerts through this path", async () => {
    const { strategyFlags } = await import("../lib/server/strategy-flags.ts");
    VALIDATED_FOR_ALERTS.push("fvg", "mean-reversion");
    try {
      const f = strategyFlags({ STRATEGIES_DISABLED: "mean-reversion, nonsense", STRATEGY_ALERTS: "fvg,strict-trend,mean-reversion", MULTI_LIVE: "1" });
      assert.equal(f.enabled["mean-reversion"], false);
      assert.equal(f.alerts.fvg, true);
      assert.equal(f.alerts["strict-trend"], false);
      assert.equal(f.alerts["mean-reversion"], false, "a switched-off module can't alert");
      assert.equal(f.live, true);
    } finally {
      VALIDATED_FOR_ALERTS.length = 0;
    }
  });
});

describe("the engine switch and the multi view", () => {
  it("DECISION_ENGINE: default legacy (validation not met), 'multi' switches, anything else falls back to the default", async () => {
    const { engineMode, strategyFlags } = await import("../lib/server/strategy-flags.ts");
    assert.equal(engineMode({}), "legacy");
    assert.equal(engineMode({ DECISION_ENGINE: "multi" }), "multi");
    assert.equal(engineMode({ DECISION_ENGINE: " MULTI " }), "multi");
    assert.equal(engineMode({ DECISION_ENGINE: "legacy" }), "legacy");
    assert.equal(engineMode({ DECISION_ENGINE: "yes" }), "legacy");
    assert.equal(strategyFlags({}).watchlistAlerts, false);
    assert.equal(strategyFlags({ WATCHLIST_ALERTS: "1" }).watchlistAlerts, true);
  });

  it("the headline adapter: open signals as the dashboard's setups, Strict Trend under its own engine id", async () => {
    const { multiSetupState, toActiveSetup } = await import("../lib/signal/multi/headline.ts");
    const st = stateWithSelection();
    const hs = multiSetupState(st, 0.3);
    assert.equal(hs.strategy, "multi");
    assert.equal(hs.status === "active", st.decision.verdict !== "WAIT");
    assert.equal(hs.active!.length, st.tracked.length);
    if (hs.setup) assert.equal(hs.setup.side, st.decision.selected!.side);
    const strict = toActiveSetup({ ...st.tracked[0]?.setup, id: "strict-trend:15m:flag:long:1764666000", strategy: "strict-trend", pattern: "flag" } as StrategySetup);
    assert.equal(strict.id, "15m:flag:long:1764666000");
    assert.equal(strict.pattern, "flag");
  });

  it("Free never gets the multi view's levels, explanations or PRE-SIGNAL conditions", async () => {
    const { toPreview } = await import("../lib/signal/redact.ts");
    const { multiSetupState } = await import("../lib/signal/multi/headline.ts");
    const { generateSignal } = await import("../lib/signal/engine.ts");
    const st = stateWithSelection();
    assert.ok(st.tracked.length > 0, "the fixture has an open signal");
    const now = new Date(END * 1000);
    const bars = (period: number, n: number, start = 4000, step = 0.8) => {
      const end = Math.floor(END / period) * period;
      return Array.from({ length: n }, (_, i) => {
        const c = start + i * step + Math.sin(i / 3) * 4;
        return { time: end - (n - 1 - i) * period, open: c - 1, high: c + 3, low: c - 3, close: c };
      });
    };
    const quote = (v: number) => ({ ticker: "X", name: "X", value: v, previousClose: v, change: 0, changePct: 0, asOf: now.toISOString() });
    const engine = generateSignal({
      mode: "day",
      hourly: bars(3600, 24 * 7),
      m30: bars(1800, 200),
      daily: bars(86400, 260, 3500, 2),
      macro: { indicators: { dxy: quote(100), us10y: quote(4.5) }, errors: {} } as never,
      now,
      shift: 0,
      candlesAsOf: now.toISOString(),
    });
    const preview = toPreview({ ...engine, setups: multiSetupState(st, 0.3), multi: st, engine: "multi", dataSource: "mt5" });
    const json = JSON.stringify({ setups: preview.setups, multi: preview.multi });
    for (const t of st.tracked) for (const v of [t.setup.entry, t.setup.stopLoss, t.setup.takeProfit]) assert.ok(!json.includes(`${v}`), `${v} leaked`);
    for (const e of st.watchlist) {
      assert.ok(!json.includes(e.trigger), "trigger condition leaked");
      if (e.triggerLevel !== null) assert.ok(!json.includes(String(e.triggerLevel)), "trigger level leaked");
    }
    assert.ok(!/"explanation"|"invalidation"|"confirmations"/.test(json), "explanation / invalidation / confirmation text leaked");
    assert.equal(preview.setups.strategy, "multi", "the call and the engine stay");
    assert.equal(preview.engine, "multi");
  });

  it("the owner's dashboard may send multi-engine setups: their own id format, every part checked", async () => {
    const { parseAlertSetup } = await import("../lib/alerts.ts");
    const base = {
      side: "long",
      tf: "15m",
      directionTf: "1H",
      pattern: "fvg",
      triggeredAt: new Date().toISOString(),
      levels: { entry: 4000, stopLoss: 3995, takeProfit: 4013, rewardToRisk: 2.6 },
    };
    assert.ok(parseAlertSetup({ ...base, id: "fvg:15m:continuation:long:1764666000" }));
    assert.equal(parseAlertSetup({ ...base, id: "fvg:1H:continuation:long:1764666000" }), null, "timeframe mismatch");
    assert.equal(parseAlertSetup({ ...base, id: "mean-reversion:15m:reversal:long:1764666000" }), null, "strategy mismatch");
    assert.equal(parseAlertSetup({ ...base, pattern: "range-bounce", id: "15m:range-bounce:long:1764666000" }), null, "range engine setups are never alerted");
  });

  it("a PRE-SIGNAL message says it isn't a trade and carries no entry, stop or target", async () => {
    const { watchlistTelegramMessage } = await import("../lib/alerts.ts");
    const msg = watchlistTelegramMessage(
      {
        id: "range-edge:1H:long:1",
        kind: "range-edge",
        tf: "1H",
        side: "long",
        regime: "ranging",
        status: "early",
        since: "2026-12-02T09:00:00.000Z",
        evidence: ["Price at the range support 3990.00"],
        trigger: "A bull rejection bar closing back above 3990.00",
        triggerLevel: 3990,
        invalidation: "A close below 3987.50",
        invalidationLevel: 3987.5,
        strategy: "mean-reversion",
      },
      "en",
    );
    assert.match(msg, /PRE-SIGNAL/);
    assert.match(msg, /Not a trade signal/);
    assert.ok(!/Entry|Stop loss|Take profit|\(SL\)|\(TP\)/.test(msg));
  });
});

describe("background job: new-strategy alerts", () => {
  type Fake = { background: Record<string, unknown> };
  const fake = ((globalThis as { __fakeSignals?: Fake }).__fakeSignals ??= { background: {} } as Fake);
  const sent = ((globalThis as { __fakeDispatched?: { kind: string; setup: { id: string } }[] }).__fakeDispatched ??= []);
  let POST: (r: Request) => Promise<Response>;
  const run = async () => {
    sent.length = 0;
    const res = await POST(new Request("https://x/api/cron/setup-alerts", { method: "POST", headers: { authorization: `Bearer ${"c".repeat(40)}` }, body: JSON.stringify({ trades: [] }) }));
    assert.equal(res.status, 200, await res.clone().text());
    return res.json();
  };
  const signal = (over: Partial<StrategySetup>): StrategySetup =>
    ({
      id: `fvg:15m:continuation:long:${Math.floor(Date.now() / 1000) - 600}`,
      strategy: "fvg",
      name: "Fair Value Gap",
      variant: "continuation",
      side: "long",
      direction: "BUY",
      regime: "trending",
      regimeDir: 1,
      tf: "15m",
      triggeredAt: new Date(Date.now() - 2 * 60_000).toISOString(),
      triggerBarTime: Math.floor(Date.now() / 1000) - 600,
      entry: 4000,
      stopLoss: 3995,
      takeProfit: 4013,
      risk: 5,
      rewardToRisk: 2.6,
      netRewardToRisk: 2.4,
      atr: 3,
      triggerBarRange: 3,
      confirmations: [],
      invalidation: "",
      explanation: "",
      sources: [],
      management: { breakEvenAtR: 1, partialShare: null, partialAtR: null, trailAtr: null },
      ...over,
    }) as StrategySetup;
  const withSignals = (signals: StrategySetup[], source = "mt5", extra: { states?: Record<string, unknown>; watchlist?: unknown[] } = {}) => {
    fake.background = {
      source,
      spread: 0.3,
      spot: 4000,
      states: extra.states ?? {},
      range: {},
      multi: {
        status: "ok",
        generatedAt: new Date().toISOString(),
        primary: null,
        regimes: [],
        modules: [],
        zones: [],
        decision: { verdict: "BUY", selected: signals[0] ?? null, supporting: [], signals, rejected: [], conflicts: null, reasons: [] },
        watchlist: extra.watchlist ?? [],
        live: false,
      },
    };
  };
  /** A running Strict Trend setup as the legacy engine reports it. */
  const strictActive = (id: string) => ({
    id,
    side: "long",
    tf: "15m",
    directionTf: "1H",
    pattern: "flag",
    triggeredAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    levels: { entry: 4000, stopLoss: 3995, takeProfit: 4012, rewardToRisk: 2.4 },
  });

  before(async () => {
    ({ POST } = await import("../app/api/cron/setup-alerts/route.ts"));
  });

  it("default: a valid FVG signal is NOT alerted, even with STRATEGY_ALERTS=fvg set (not validated)", async () => {
    process.env.STRATEGY_ALERTS = "fvg";
    try {
      withSignals([signal({})]);
      await run();
      assert.equal(sent.length, 0);
    } finally {
      delete process.env.STRATEGY_ALERTS;
    }
  });

  it("STRATEGY_ALERTS=fvg (fvg validated): the fresh, 2:1+ signal goes out once through the strategy sender", async () => {
    process.env.STRATEGY_ALERTS = "fvg";
    VALIDATED_FOR_ALERTS.push("fvg");
    try {
      withSignals([signal({})]);
      await run();
      assert.deepEqual(sent.map((s) => s.kind), ["strategy"]);
    } finally {
      delete process.env.STRATEGY_ALERTS;
      VALIDATED_FOR_ALERTS.length = 0;
    }
  });

  it("…but never a stale one, one under 2:1, another module's, or anything when the data isn't MT5", async () => {
    process.env.STRATEGY_ALERTS = "fvg";
    VALIDATED_FOR_ALERTS.push("fvg");
    try {
      withSignals([
        signal({ id: "fvg:15m:continuation:long:1", triggeredAt: new Date(Date.now() - 3 * 3600_000).toISOString() }),
        signal({ id: "fvg:15m:continuation:long:2", rewardToRisk: 1.9 }),
        signal({ id: "mean-reversion:15m:reversal:long:3", strategy: "mean-reversion" }),
      ]);
      const body = await run();
      assert.equal(sent.length, 0, JSON.stringify(body.skipped));
      withSignals([signal({})], "yahoo");
      await run();
      assert.equal(sent.length, 0);
    } finally {
      delete process.env.STRATEGY_ALERTS;
      VALIDATED_FOR_ALERTS.length = 0;
    }
  });

  it("DECISION_ENGINE=multi: the engine's own signals go out (Strict Trend in its usual id and message), legacy-only setups don't", async () => {
    process.env.DECISION_ENGINE = "multi";
    try {
      const barTime = Math.floor(Date.now() / 1000) - 600;
      const strictSig = signal({ id: `strict-trend:15m:flag:long:${barTime}`, strategy: "strict-trend", name: "Strict Trend · Flag", variant: "trend", pattern: "flag" });
      withSignals([signal({}), strictSig], "mt5", {
        // The legacy engine also runs a second Strict Trend setup the multi engine did NOT signal.
        states: { day: { status: "active", setup: null, active: [strictActive(`15m:flag:long:${barTime}`), strictActive(`1H:flag:long:${barTime}`)], pending: [], closed: [], gates: [], spread: 0.3 } },
      });
      const body = await run();
      assert.equal(body.engine, "multi");
      assert.deepEqual(sent.map((x) => [x.kind, x.setup.id]).sort(), [
        ["strategy", signal({}).id],
        ["strict", `15m:flag:long:${barTime}`],
      ].sort());
    } finally {
      delete process.env.DECISION_ENGINE;
    }
  });

  it("legacy (the default) restores the original behaviour: every new Strict Trend setup, no multi signal without STRATEGY_ALERTS", async () => {
    delete process.env.DECISION_ENGINE;
    const barTime = Math.floor(Date.now() / 1000) - 600;
    withSignals([signal({})], "mt5", {
      states: { day: { status: "active", setup: null, active: [strictActive(`15m:flag:long:${barTime}`), strictActive(`1H:flag:long:${barTime}`)], pending: [], closed: [], gates: [], spread: 0.3 } },
    });
    const body = await run();
    assert.equal(body.engine, "legacy");
    assert.deepEqual(sent.map((x) => x.kind), ["strict", "strict"]);
  });

  it("PRE-SIGNALS: never sent by default; with WATCHLIST_ALERTS=1 only fresh, still-early ones, in their own message", async () => {
    const fresh = new Date(Date.now() - 5 * 60_000).toISOString();
    const watch = (over: Record<string, unknown>) => ({
      id: "compression:1H:both:1",
      kind: "compression",
      tf: "1H",
      side: null,
      regime: "unclear",
      status: "early",
      since: fresh,
      evidence: ["squeeze"],
      trigger: "a strong close above 4010 or below 3990",
      triggerLevel: null,
      invalidation: "none",
      invalidationLevel: null,
      strategy: "volatility-expansion",
      ...over,
    });
    const list = [watch({}), watch({ id: "old", since: new Date(Date.now() - 3 * 3600_000).toISOString() }), watch({ id: "done", status: "confirmed" })];
    withSignals([], "mt5", { watchlist: list });
    await run();
    assert.equal(sent.length, 0, "off by default");
    process.env.WATCHLIST_ALERTS = "1";
    try {
      withSignals([], "mt5", { watchlist: list });
      await run();
      assert.deepEqual(sent.map((x) => [x.kind, x.setup.id]), [["watch", "compression:1H:both:1"]]);
      withSignals([], "yahoo", { watchlist: list });
      await run();
      assert.equal(sent.length, 0, "nothing on non-MT5 data");
    } finally {
      delete process.env.WATCHLIST_ALERTS;
    }
  });
});
