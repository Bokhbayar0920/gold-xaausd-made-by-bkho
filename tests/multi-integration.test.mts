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

  it("STRATEGIES_DISABLED, STRATEGY_ALERTS and MULTI_LIVE override it; Strict Trend never alerts through this path", async () => {
    const { strategyFlags } = await import("../lib/server/strategy-flags.ts");
    const f = strategyFlags({ STRATEGIES_DISABLED: "mean-reversion, nonsense", STRATEGY_ALERTS: "fvg,strict-trend,mean-reversion", MULTI_LIVE: "1" });
    assert.equal(f.enabled["mean-reversion"], false);
    assert.equal(f.alerts.fvg, true);
    assert.equal(f.alerts["strict-trend"], false);
    assert.equal(f.alerts["mean-reversion"], false, "a switched-off module can't alert");
    assert.equal(f.live, true);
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
  const withSignals = (signals: StrategySetup[], source = "mt5") => {
    fake.background = {
      source,
      spread: 0.3,
      spot: 4000,
      states: {},
      range: {},
      multi: {
        status: "ok",
        generatedAt: new Date().toISOString(),
        primary: null,
        regimes: [],
        modules: [],
        zones: [],
        decision: { verdict: "BUY", selected: signals[0] ?? null, supporting: [], signals, rejected: [], conflicts: null, reasons: [] },
        live: false,
      },
    };
  };

  before(async () => {
    ({ POST } = await import("../app/api/cron/setup-alerts/route.ts"));
  });

  it("default (shadow mode): a valid FVG signal is NOT alerted", async () => {
    delete process.env.STRATEGY_ALERTS;
    withSignals([signal({})]);
    await run();
    assert.equal(sent.length, 0);
  });

  it("STRATEGY_ALERTS=fvg: the fresh, 2:1+ signal goes out once through the strategy sender", async () => {
    process.env.STRATEGY_ALERTS = "fvg";
    try {
      withSignals([signal({})]);
      await run();
      assert.deepEqual(sent.map((s) => s.kind), ["strategy"]);
    } finally {
      delete process.env.STRATEGY_ALERTS;
    }
  });

  it("…but never a stale one, one under 2:1, another module's, or anything when the data isn't MT5", async () => {
    process.env.STRATEGY_ALERTS = "fvg";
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
    }
  });
});
