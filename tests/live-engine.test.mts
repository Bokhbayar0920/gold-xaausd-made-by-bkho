// Live setup engine (lib/signal/live): synthetic candle fixtures only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateCandles, CHART_TIMEFRAMES, TIMEFRAME_SECONDS } from "../lib/candles.ts";
import type { Candle } from "../lib/types.ts";
import { evaluateChart, evaluateLiveSetups, timeBlocked } from "../lib/signal/live/engine.ts";
import { SetupLock } from "../lib/signal/live/lock.ts";
import type { LiveSetup } from "../lib/signal/live/types.ts";
import { bullishPullback, chop, flip, fromSteps, H, T0, waves } from "./fixtures/live-fixtures.mts";

const run = (h1: Candle[], now: number, spread = 0.3) => evaluateChart("1H", h1, aggregateCandles(h1, 4), now, spread);
const closeOf = (h1: Candle[]) => h1[h1.length - 1].time + H + 60;
const TREND = waves(420, 8, 3, 5, 2.4);

function assertActionable(s: LiveSetup, direction: "BUY" | "SELL") {
  assert.equal(s.direction, direction, s.reasoning.join(" | "));
  assert.ok(s.id && s.setupType && s.triggeredAt);
  const [e, sl, tp] = [s.entry!, s.stopLoss!, s.takeProfit!];
  if (direction === "BUY") assert.ok(sl < e && e < tp);
  else assert.ok(tp < e && e < sl);
  // RR >= 2 on the published (rounded) levels too.
  assert.ok(s.rewardToRisk! >= 2 && Math.abs(tp - e) / Math.abs(e - sl) >= 2 - 1e-9);
  assert.equal(s.mtfAlignment.aligned, true);
  assert.equal(s.mtfAlignment.htfTrend, direction === "BUY" ? "up" : "down");
  assert.ok(s.invalidationLevel !== null && s.keyLevels.length >= 2 && s.reasoning.length >= 3);
  assert.ok(s.confidence > 0 && s.confidence <= 100);
}

describe("live engine: actionable setups", () => {
  it("bullish trend pullback to the 20 EMA gives a BUY with RR >= 2", () => {
    const f = bullishPullback();
    const s = evaluateChart("1H", f.h1, f.h4, f.now, 0.3);
    assertActionable(s, "BUY");
    assert.equal(s.setupType, "trend-pullback");
    assert.match(s.reasoning[1], /pullback .* tested the 20 EMA/);
  });

  it("the mirrored (bearish) pullback gives a SELL with RR >= 2", () => {
    const f = bullishPullback();
    const s = evaluateChart("1H", flip(f.h1), flip(f.h4), f.now, 0.3);
    assertActionable(s, "SELL");
    assert.equal(s.setupType, "trend-pullback");
    assert.match(s.reasoning[1], /prior bar's low/);
    assert.ok(s.keyLevels.some((k) => k.label === "impulse low"));
  });

  it("volatility compression breakout in the trend's direction gives a BUY, and its mirror a SELL", () => {
    const h1 = fromSteps([...TREND, 0.6, -0.5, 0.4, -0.6, 0.5, -0.4, 0.6, -0.5, 0.4, -0.3, 4.5]);
    const buy = run(h1, closeOf(h1));
    assertActionable(buy, "BUY");
    assert.equal(buy.setupType, "compression-breakout");
    assertActionable(run(flip(h1), closeOf(h1)), "SELL");
  });

  it("liquidity sweep of the range low with a close back above gives a BUY, and its mirror a SELL", () => {
    const h1 = fromSteps([...TREND, ...Array.from({ length: 28 }, (_, k) => (k % 2 ? 1 : -1)), -2.5, 3.5]);
    h1[h1.length - 2].low -= 1; // the sweep wick
    const buy = run(h1, closeOf(h1));
    assertActionable(buy, "BUY");
    assert.equal(buy.setupType, "liquidity-sweep");
    assert.match(buy.reasoning[1], /stops under .* close back above/);
    assertActionable(run(flip(h1), closeOf(h1)), "SELL");
  });
});

describe("live engine: stays flat", () => {
  it("sideways chop returns WAIT, with the higher chart named", () => {
    const c = chop();
    const s = run(c, closeOf(c));
    assert.equal(s.direction, "WAIT");
    assert.equal(s.entry, null);
    assert.equal(s.mtfAlignment.htfTrend, "none");
    assert.match(s.reasoning[0], /4H is not trending/);
  });

  it("a high spread returns WAIT on an otherwise valid setup", () => {
    const f = bullishPullback();
    const s = evaluateChart("1H", f.h1, f.h4, f.now, 3);
    assert.equal(s.direction, "WAIT");
    assert.ok(s.reasoning.some((r) => /spread 3\.00/.test(r)), s.reasoning.join(" | "));
  });

  it("a lower-timeframe setup against the higher-timeframe trend is not taken", () => {
    const f = bullishPullback();
    // Bullish 1H, but a bearish 4H bias chart: neither side qualifies.
    const s = evaluateChart("1H", f.h1, flip(f.h4), f.now, 0.3);
    assert.equal(s.direction, "WAIT");
  });

  it("too little history waits instead of guessing", () => {
    const f = bullishPullback();
    assert.equal(evaluateChart("1H", f.h1.slice(-50), f.h4, f.now, 0.3).direction, "WAIT");
  });

  it("the forming bar never triggers: before the trigger bar closes there is no setup", () => {
    const f = bullishPullback();
    const trigger = f.h1[f.h1.length - 2];
    const s = evaluateChart("1H", f.h1.slice(0, -1), f.h4, trigger.time + 1800, 0.3); // trigger bar half-formed
    assert.equal(s.direction, "WAIT");
  });

  it("guardrails: quiet Asian hours on charts up to 15m, not on 1H", () => {
    const at = (h: number) => Date.UTC(2025, 2, 4, h) / 1000;
    assert.equal(timeBlocked("15m", at(3)), "quiet Asian session");
    assert.equal(timeBlocked("1H", at(3)), null);
    assert.equal(timeBlocked("15m", at(13)), null);
  });
});

describe("live engine: locked levels", () => {
  it("levels do not move on later ticks, nor when the candle window slides", () => {
    const f = bullishPullback();
    const first = evaluateChart("1H", f.h1, f.h4, f.now, 0.3);
    const later = f.h1.map((c) => ({ ...c }));
    const forming = later[later.length - 1];
    forming.high += 0.8; // more ticks inside the forming bar, far from stop and target
    forming.close += 0.6;
    const again = evaluateChart("1H", later.slice(5), f.h4, f.now + 1500, 0.3);
    assert.equal(again.id, first.id);
    assert.deepEqual([again.entry, again.stopLoss, again.takeProfit], [first.entry, first.stopLoss, first.takeProfit]);
  });

  it("the lock store keeps the first levels for an id even if a recomputation drifts", () => {
    const f = bullishPullback();
    const lock = new SetupLock();
    const a = lock.apply(evaluateLiveSetups({ bars: { "1H": f.h1, "4H": f.h4 }, now: new Date(f.now * 1000), timeframes: ["1H"], spread: 0.3 }));
    const b = lock.apply(evaluateLiveSetups({ bars: { "1H": f.h1, "4H": f.h4 }, now: new Date(f.now * 1000), timeframes: ["1H"], spread: 0.35 }));
    assert.equal(b.setups[0].id, a.setups[0].id);
    assert.deepEqual([b.setups[0].entry, b.setups[0].stopLoss, b.setups[0].takeProfit], [a.setups[0].entry, a.setups[0].stopLoss, a.setups[0].takeProfit]);
    assert.equal(lock.size, 1);
  });

  it("a setup ends when price touches its stop, and the lock is released", () => {
    const f = bullishPullback();
    const lock = new SetupLock();
    const now = new Date(f.now * 1000);
    const open = lock.apply(evaluateLiveSetups({ bars: { "1H": f.h1, "4H": f.h4 }, now, timeframes: ["1H"], spread: 0.3 })).setups[0];
    const hit = f.h1.map((c) => ({ ...c }));
    hit[hit.length - 1].low = open.stopLoss! - 0.5; // the forming bar trades through the stop
    const after = lock.apply(evaluateLiveSetups({ bars: { "1H": hit, "4H": f.h4 }, now, timeframes: ["1H"], spread: 0.3 })).setups[0];
    assert.notEqual(after.id, open.id);
    assert.equal(after.direction, "WAIT");
    assert.equal(lock.size, 0);
  });
});

describe("live engine: all eight timeframes", () => {
  it("answers for every chart, highest first, with its bias chart", () => {
    const bars: Partial<Record<(typeof CHART_TIMEFRAMES)[number], Candle[]>> = {};
    for (const tf of CHART_TIMEFRAMES) bars[tf] = fromSteps(TREND, 2000, T0, TIMEFRAME_SECONDS[tf]);
    const last = Math.max(...Object.values(bars).map((b) => b![b!.length - 1].time + 7 * 86400));
    const state = evaluateLiveSetups({ bars, now: new Date(last * 1000), spread: 0.3 });
    assert.deepEqual(state.setups.map((s) => s.tf), ["1W", "1D", "4H", "1H", "30m", "15m", "5m", "1m"]);
    assert.deepEqual(state.setups.map((s) => s.mtfAlignment.htf), ["1W", "1W", "1D", "4H", "4H", "1H", "1H", "15m"]);
    for (const s of state.setups) {
      assert.ok(["BUY", "SELL", "WAIT"].includes(s.direction));
      if (s.direction !== "WAIT") assert.ok(s.rewardToRisk! >= 2);
    }
    // A missing chart is reported, not skipped.
    const partial = evaluateLiveSetups({ bars: { "1H": bars["1H"] }, now: new Date(last * 1000), timeframes: ["1H"] });
    assert.match(partial.setups[0].reasoning[0], /unavailable/);
  });
});
