// Live setup engine (lib/signal/live): synthetic candle fixtures only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateCandles, CHART_TIMEFRAMES, TIMEFRAME_SECONDS } from "../lib/candles.ts";
import type { Candle } from "../lib/types.ts";
import { coolingSides, cooldownBars, evaluateChart, evaluateLiveSetups, timeBlocked } from "../lib/signal/live/engine.ts";
import { SetupLock } from "../lib/signal/live/lock.ts";
import type { LiveSetup } from "../lib/signal/live/types.ts";
import { bullishPullback, chop, flatDays, flip, fromSteps, H, T0, waves } from "./fixtures/live-fixtures.mts";

const run = (h1: Candle[], now: number, spread = 0.3, day: Candle[] = aggregateCandles(h1, 24)) => evaluateChart("1H", h1, aggregateCandles(h1, 4), now, spread, day);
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
    const s = evaluateChart("1H", f.h1, f.h4, f.now, 0.3, f.d1);
    assertActionable(s, "BUY");
    assert.equal(s.setupType, "trend-pullback");
    assert.match(s.reasoning[1], /pullback .* tested the 20 EMA/);
  });

  it("the mirrored (bearish) pullback gives a SELL with RR >= 2", () => {
    const f = bullishPullback();
    const s = evaluateChart("1H", flip(f.h1), flip(f.h4), f.now, 0.3, flip(f.d1));
    assertActionable(s, "SELL");
    assert.equal(s.setupType, "trend-pullback");
    assert.match(s.reasoning[1], /prior bar's low/);
    assert.ok(s.keyLevels.some((k) => k.label === "impulse low"));
  });

  it("volatility compression breakout in the trend's direction gives a BUY, and its mirror a SELL", () => {
    const h1 = fromSteps([...TREND, 0.6, -0.5, 0.4, -0.6, 0.5, -0.4, 0.6, -0.5, 0.4, -0.3, 4.5]);
    const day = flatDays(h1, 4); // a day range of ~1.5 hourly ATR: this fixture's hourly bars are far smoother than gold's
    const buy = run(h1, closeOf(h1), 0.3, day);
    assertActionable(buy, "BUY");
    assert.equal(buy.setupType, "compression-breakout");
    assertActionable(run(flip(h1), closeOf(h1), 0.3, day), "SELL");
  });

  it("liquidity sweep of the range low with a close back above gives a BUY, and its mirror a SELL", () => {
    const h1 = fromSteps([...TREND, ...Array.from({ length: 28 }, (_, k) => (k % 2 ? 1 : -1)), -2.5, 3.5]);
    h1[h1.length - 2].low -= 1; // the sweep wick
    const day = flatDays(h1, 10); // ~4 hourly ATR, as on gold
    const buy = run(h1, closeOf(h1), 0.3, day);
    assertActionable(buy, "BUY");
    assert.equal(buy.setupType, "liquidity-sweep");
    assert.match(buy.reasoning[1], /stops under .* close back above/);
    assertActionable(run(flip(h1), closeOf(h1), 0.3, day), "SELL");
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
    const s = evaluateChart("1H", f.h1, f.h4, f.now, 3, f.d1);
    assert.equal(s.direction, "WAIT");
    assert.ok(s.reasoning.some((r) => /spread 3\.00/.test(r)), s.reasoning.join(" | "));
  });

  it("a lower-timeframe setup against the higher-timeframe trend is not taken", () => {
    const f = bullishPullback();
    // Bullish 1H, but a bearish 4H bias chart: neither side qualifies.
    const s = evaluateChart("1H", f.h1, flip(f.h4), f.now, 0.3, f.d1);
    assert.equal(s.direction, "WAIT");
  });

  it("too little history waits instead of guessing", () => {
    const f = bullishPullback();
    assert.equal(evaluateChart("1H", f.h1.slice(-50), f.h4, f.now, 0.3, f.d1).direction, "WAIT");
  });

  it("the forming bar never triggers: before the trigger bar closes there is no setup", () => {
    const f = bullishPullback();
    const trigger = f.h1[f.h1.length - 2];
    const s = evaluateChart("1H", f.h1.slice(0, -1), f.h4, trigger.time + 1800, 0.3, f.d1); // trigger bar half-formed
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
    const first = evaluateChart("1H", f.h1, f.h4, f.now, 0.3, f.d1);
    const later = f.h1.map((c) => ({ ...c }));
    const forming = later[later.length - 1];
    forming.high += 0.8; // more ticks inside the forming bar, far from stop and target
    forming.close += 0.6;
    const again = evaluateChart("1H", later.slice(5), f.h4, f.now + 1500, 0.3, f.d1);
    assert.equal(again.id, first.id);
    assert.deepEqual([again.entry, again.stopLoss, again.takeProfit], [first.entry, first.stopLoss, first.takeProfit]);
  });

  it("the lock store keeps the first levels for an id even if a recomputation drifts", () => {
    const f = bullishPullback();
    const lock = new SetupLock();
    const a = lock.apply(evaluateLiveSetups({ bars: { "1H": f.h1, "4H": f.h4, "1D": f.d1 }, now: new Date(f.now * 1000), timeframes: ["1H"], spread: 0.3 }));
    const b = lock.apply(evaluateLiveSetups({ bars: { "1H": f.h1, "4H": f.h4, "1D": f.d1 }, now: new Date(f.now * 1000), timeframes: ["1H"], spread: 0.35 }));
    assert.equal(b.setups[0].id, a.setups[0].id);
    assert.deepEqual([b.setups[0].entry, b.setups[0].stopLoss, b.setups[0].takeProfit], [a.setups[0].entry, a.setups[0].stopLoss, a.setups[0].takeProfit]);
    assert.equal(lock.size, 1);
  });

  it("a setup ends when price touches its stop, and the lock is released", () => {
    const f = bullishPullback();
    const lock = new SetupLock();
    const now = new Date(f.now * 1000);
    const open = lock.apply(evaluateLiveSetups({ bars: { "1H": f.h1, "4H": f.h4, "1D": f.d1 }, now, timeframes: ["1H"], spread: 0.3 })).setups[0];
    const hit = f.h1.map((c) => ({ ...c }));
    hit[hit.length - 1].low = open.stopLoss! - 0.5; // the forming bar trades through the stop
    const after = lock.apply(evaluateLiveSetups({ bars: { "1H": hit, "4H": f.h4, "1D": f.d1 }, now, timeframes: ["1H"], spread: 0.3 })).setups[0];
    assert.notEqual(after.id, open.id);
    assert.equal(after.direction, "WAIT");
    assert.equal(lock.size, 0);
  });
});

describe("live engine: stop placement (Donnelly ch. 12) and cooling off", () => {
  const sweep = () => {
    const h1 = fromSteps([...TREND, ...Array.from({ length: 28 }, (_, k) => (k % 2 ? 1 : -1)), -2.5, 3.5]);
    h1[h1.length - 2].low -= 1;
    return h1;
  };

  it("the stop sits beyond the structure by at least 20% of the average day range plus the spread", () => {
    const h1 = sweep();
    const s = run(h1, closeOf(h1), 0.3, flatDays(h1, 10));
    assertActionable(s, "BUY");
    // anchor (the sweep extreme) - stop >= 0.2 * 10 + 0.3 (rounded levels: allow one cent)
    assert.ok(s.invalidationLevel! - s.stopLoss! >= 0.2 * 10 + 0.3 - 0.011, `${s.invalidationLevel} ${s.stopLoss}`);
    // A bigger day range moves the stop further out; the buffer is ~11 hourly ATR/10 here, still inside 4 ATR.
    const wider = run(h1, closeOf(h1), 0.3, flatDays(h1, 12));
    assert.ok(wider.stopLoss! < s.stopLoss!);
  });

  it("a chart too small for a safe stop stays flat and says so", () => {
    const h1 = sweep();
    // A day range of 40 puts the buffer at 8 dollars, about 3 hourly ATR: with the structure the stop is over 4 ATR away.
    const s = run(h1, closeOf(h1), 0.3, flatDays(h1, 40));
    assert.equal(s.direction, "WAIT");
    assert.ok(s.reasoning.some((r) => /day-range buffer/.test(r)), s.reasoning.join(" | "));
  });

  it("without closed daily history the chart waits instead of guessing a stop", () => {
    const f = bullishPullback();
    const s = evaluateChart("1H", f.h1, f.h4, f.now, 0.3);
    assert.equal(s.direction, "WAIT");
    assert.match(s.reasoning[0], /closed 1D candles/);
    assert.equal(evaluateChart("1H", f.h1, f.h4, f.now, 0.3, f.d1.slice(0, 10)).direction, "WAIT");
  });

  it("the levels do not change when a later day closes (the day range is read at the trigger bar)", () => {
    const h1 = sweep();
    const day = flatDays(h1, 10);
    const first = run(h1, closeOf(h1), 0.3, day);
    const bigger = day.map((d, k) => (k === day.length - 1 ? { ...d, high: d.high + 80 } : d)); // today's day bar is not closed yet
    const again = run(h1, closeOf(h1), 0.3, bigger);
    assert.deepEqual([again.entry, again.stopLoss, again.takeProfit], [first.entry, first.stopLoss, first.takeProfit]);
  });

  it("cooling-off is 4 hours: 4 bars on 1H, 16 on 15m, and at least one bar on the big charts", () => {
    assert.equal(cooldownBars("1H"), 4);
    assert.equal(cooldownBars("15m"), 16);
    assert.equal(cooldownBars("4H"), 1);
    assert.equal(cooldownBars("1D"), 1);
    assert.equal(cooldownBars("1W"), 1);
  });

  it("after a stopped-out BUY that side cools off; a target hit or a running setup does not", () => {
    const f = bullishPullback();
    const now = f.now;
    const side = (h1: Candle[]) => coolingSides("1H", h1, f.h4, f.d1, now, 0.3);
    assert.deepEqual(side(f.h1), { long: false, short: false }); // running BUY
    const open = evaluateChart("1H", f.h1, f.h4, now, 0.3, f.d1);
    const hitStop = f.h1.map((c) => ({ ...c }));
    hitStop[hitStop.length - 1].low = open.stopLoss! - 0.5;
    assert.deepEqual(side(hitStop), { long: true, short: false });
    const hitTarget = f.h1.map((c) => ({ ...c }));
    hitTarget[hitTarget.length - 1].high = open.takeProfit! + 0.5;
    assert.deepEqual(side(hitTarget), { long: false, short: false });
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
