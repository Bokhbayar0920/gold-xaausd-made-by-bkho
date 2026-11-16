/**
 * Indicators for one chart, computed once and shared by every module (no module recomputes them).
 * Reuses the engine's own math: Wilder's DMI/ATR and the EMA/SMA from lib/signal/setups/ta.ts, RSI
 * from lib/signal/indicators.ts. Every series is causal: value i uses bars 0..i only.
 *
 * Like the Strict Trend engine, modules write their rule once for a LONG and run shorts on the
 * mirrored series (ta.ts mirror), so BUY and SELL follow identical rules. A context is built per side.
 */
import { rsi } from "../indicators";
import { dmi, ema, mirror, sma } from "../setups/ta";
import type { Candle } from "../../types";
import type { SetupSide } from "../setups/types";

export interface ChartContext {
  side: SetupSide;
  /** Side-space bars: the real bars for a long, the mirror image for a short. */
  b: Candle[];
  atr: number[];
  adx: number[];
  plusDi: number[];
  minusDi: number[];
  ema20: number[];
  ema50: number[];
  sma20: number[];
  bbUpper: number[];
  bbLower: number[];
  /** (upper − lower) / middle. */
  bandwidth: number[];
  rsi: number[];
  /** Confirmed swing lows / highs in side space (see pivots()). */
  lows: Pivot[];
  highs: Pivot[];
}

export interface Pivot {
  /** Bar of the extreme. */
  index: number;
  price: number;
  /** First bar at whose close the pivot is known: index + strength (it needs `strength` bars after it). */
  confirmedAt: number;
}

/**
 * Swing lows and highs: a bar strictly beyond the `strength` bars before it and at least as far as
 * the `strength` bars after it (so two equal lows are one swing, at the first). A pivot at bar k is
 * only usable from bar k + strength on, when its right side has closed: no future bars are used.
 */
export function pivots(b: Candle[], strength: number): { lows: Pivot[]; highs: Pivot[] } {
  const lows: Pivot[] = [];
  const highs: Pivot[] = [];
  for (let k = strength; k < b.length - strength; k++) {
    let isLow = true;
    let isHigh = true;
    for (let j = k - strength; j <= k + strength; j++) {
      if (j === k) continue;
      if (j < k ? b[j].low <= b[k].low : b[j].low < b[k].low) isLow = false;
      if (j < k ? b[j].high >= b[k].high : b[j].high > b[k].high) isHigh = false;
      if (!isLow && !isHigh) break;
    }
    if (isLow) lows.push({ index: k, price: b[k].low, confirmedAt: k + strength });
    if (isHigh) highs.push({ index: k, price: b[k].high, confirmedAt: k + strength });
  }
  return { lows, highs };
}

/** Rolling population standard deviation of the last n values (NaN until there are n). */
function rollingStd(values: number[], n: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  for (let i = n - 1; i < values.length; i++) {
    let s = 0;
    let s2 = 0;
    for (let k = i - n + 1; k <= i; k++) {
      s += values[k];
      s2 += values[k] * values[k];
    }
    const mean = s / n;
    out[i] = Math.sqrt(Math.max(0, s2 / n - mean * mean));
  }
  return out;
}

export function buildContext(bars: Candle[], side: SetupSide, opts: { bbPeriod?: number; bbStd?: number; rsiPeriod?: number; pivotStrength?: number } = {}): ChartContext {
  const { bbPeriod = 20, bbStd = 2, rsiPeriod = 14, pivotStrength = 3 } = opts;
  const b = side === "long" ? bars : mirror(bars);
  const closes = b.map((c) => c.close);
  const d = dmi(b);
  const mid = sma(closes, bbPeriod);
  const sd = rollingStd(closes, bbPeriod);
  const bbUpper = mid.map((m, i) => m + bbStd * sd[i]);
  const bbLower = mid.map((m, i) => m - bbStd * sd[i]);
  const { lows, highs } = pivots(b, pivotStrength);
  return {
    side,
    b,
    atr: d.atr,
    adx: d.adx,
    plusDi: d.plusDi,
    minusDi: d.minusDi,
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    sma20: mid,
    bbUpper,
    bbLower,
    // In side space a short's "middle" is negative; the width ratio uses magnitudes.
    bandwidth: mid.map((m, i) => (Math.abs(m) > 0 ? (bbUpper[i] - bbLower[i]) / Math.abs(m) : NaN)),
    rsi: rsi(closes, rsiPeriod),
    lows,
    highs,
  };
}

/** Both sides of one chart, built once. */
export interface ChartPair {
  long: ChartContext;
  short: ChartContext;
}

export const buildPair = (bars: Candle[]): ChartPair => ({ long: buildContext(bars, "long"), short: buildContext(bars, "short") });

/** Index of the last bar that has closed by `atSec` (bar time + period ≤ atSec), or −1. */
export function lastClosedIndex(bars: Candle[], period: number, atSec: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let found = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].time + period <= atSec) {
      found = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return found;
}

/** Where the close sits in its bar: 0 = at the low, 1 = at the high. */
export const closeLocation = (c: Candle) => (c.high > c.low ? (c.close - c.low) / (c.high - c.low) : 0.5);
export const bodySize = (c: Candle) => Math.abs(c.close - c.open);
export const barRange = (c: Candle) => c.high - c.low;

/** Percentile rank (0-100) of values[i] among the `window` values ending at i (NaN if not enough data). */
export function percentileRank(values: number[], i: number, window: number): number {
  if (i < window - 1 || !Number.isFinite(values[i])) return NaN;
  let below = 0;
  let n = 0;
  for (let k = i - window + 1; k <= i; k++) {
    if (!Number.isFinite(values[k])) continue;
    n++;
    if (values[k] <= values[i]) below++;
  }
  return n >= window / 2 ? (100 * below) / n : NaN;
}

/** Median of the `window` finite values ending at i. */
export function rollingMedian(values: number[], i: number, window: number): number {
  const xs: number[] = [];
  for (let k = Math.max(0, i - window + 1); k <= i; k++) if (Number.isFinite(values[k])) xs.push(values[k]);
  if (xs.length < window / 2) return NaN;
  xs.sort((a, b) => a - b);
  const m = xs.length >> 1;
  return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
}
