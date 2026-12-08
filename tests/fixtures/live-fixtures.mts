// Synthetic candle fixtures for the live setup engine tests (no market data). Times are in 2025, outside the
// high-impact release calendar (lib/signal/calendar.ts covers 2026-2027), so the news guardrail stays out of the way.
import type { Candle } from "../../lib/types.ts";
import { aggregateCandles } from "../../lib/candles.ts";

export const H = 3600;
/** Monday 2025-03-03 00:00 UTC. */
export const T0 = Date.UTC(2025, 2, 3) / 1000;

/** Bars from per-bar close changes: open = previous close, wicks 0.4 beyond the body. */
export function fromSteps(steps: number[], start = 2000, t0 = T0, period = H, wick = 0.4): Candle[] {
  let c = start;
  return steps.map((d, k) => {
    const open = c;
    c = open + d;
    return { time: t0 + k * period, open, high: Math.max(open, c) + wick, low: Math.min(open, c) - wick, close: c };
  });
}

/** Repeating waves: `up` bars of +a, then `down` bars of -b (a trend with clear pullbacks). */
export const waves = (n: number, up: number, a: number, down: number, b: number): number[] =>
  Array.from({ length: n }, (_, k) => (k % (up + down) < up ? a : -b));

/** A bullish 1H series that ends right after a pullback-confirmation bar, plus its 4H bias chart and the 1D chart that sizes the stop buffer. */
export function bullishPullback(): { h1: Candle[]; h4: Candle[]; d1: Candle[]; now: number } {
  const steps = waves(436, 8, 3, 5, 2.4); // 8 x +3, 5 x -2.4: 50% pullbacks inside a steady uptrend
  // End on the first up bar after a full pullback: index 435 (= 33 waves * 13 + 6) is a down bar;
  // trim to the first up bar of the next wave.
  let n = steps.length;
  while ((n - 1) % 13 !== 0) n--; // the bar at index n-1 is the first up bar of a wave
  const h1 = fromSteps(steps.slice(0, n));
  const now = h1[h1.length - 1].time + H + 60; // the trigger bar has closed; one minute into the next
  // The forming bar (opened at the trigger close) moves a little, nowhere near stop or target.
  const last = h1[h1.length - 1];
  h1.push({ time: last.time + H, open: last.close, high: last.close + 0.5, low: last.close - 0.3, close: last.close + 0.2 });
  return { h1, h4: aggregateCandles(h1, 4), d1: aggregateCandles(h1, 24), now };
}

/** The exact mirror of a series around `pivot` (a bearish twin of a bullish fixture). */
export const flip = (c: Candle[], pivot = 4000): Candle[] =>
  c.map((b) => ({ time: b.time, open: pivot - b.open, high: pivot - b.low, low: pivot - b.high, close: pivot - b.close }));

/** Sideways chop: alternating moves with no drift. */
export function chop(n = 440): Candle[] {
  return fromSteps(Array.from({ length: n }, (_, k) => [2.5, -3, 3.5, -2, -2.5, 3, -3.5, 2][k % 8]));
}

/**
 * Flat daily candles, each spanning exactly `range` dollars, covering the hourly series: the average day
 * range (ATR 14) is then `range`. Gold's real day range is about 4x its hourly ATR; the smooth synthetic
 * hourly trends here have a day range far above that when aggregated, so tests that need a particular
 * stop buffer set it explicitly.
 */
export function flatDays(h1: Candle[], range: number): Candle[] {
  const d0 = Math.floor(h1[0].time / 86400) * 86400;
  const n = Math.ceil((h1[h1.length - 1].time - d0) / 86400) + 1;
  return Array.from({ length: n }, (_, k) => ({ time: d0 + k * 86400, open: 2000, high: 2000 + range / 2, low: 2000 - range / 2, close: 2000 }));
}
