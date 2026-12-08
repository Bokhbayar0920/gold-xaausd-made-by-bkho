// Deep Research Engine: textbook indicator formulas (Murphy ch. 9-10, Wilder), restated here because research code may import only
// a short allowlist of pure signal modules (tests/research-isolation.test.mts). tests/deep-indicators.test.mts checks parity against
// lib/signal/indicators.ts and lib/signal/setups/ta.ts on fixtures. Every function is CAUSAL: the value at index i uses bars 0..i only
// (checked by a truncation test), and is NaN until it has enough bars. The formulas are descriptive; no reading of them is a forecast.
import type { Candle } from "../../lib/types.ts";

const nan = (n: number) => new Array<number>(n).fill(NaN);

export function sma(values: number[], n: number): number[] {
  const out = nan(values.length);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Exponential average seeded with the simple average of the first n values (the convention of lib/signal/indicators.ts). */
export function ema(values: number[], n: number): number[] {
  const out = nan(values.length);
  if (values.length < n) return out;
  const k = 2 / (n + 1);
  let prev = values.slice(0, n).reduce((s, v) => s + v, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI (Murphy ch. 10): 100 - 100 / (1 + average gain / average loss). */
export function rsi(closes: number[], n = 14): number[] {
  const out = nan(closes.length);
  if (closes.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    gain += Math.max(d, 0);
    loss += Math.max(-d, 0);
  }
  gain /= n;
  loss /= n;
  out[n] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** MACD (Murphy ch. 10): difference of two exponential averages, its signal average and the histogram. */
export function macd(closes: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => f[i] - s[i]);
  const first = line.findIndex((v) => Number.isFinite(v));
  const sig = nan(closes.length);
  if (first >= 0) ema(line.slice(first), signal).forEach((v, i) => (sig[first + i] = v));
  return { line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

const trueRange = (c: Candle[], i: number) => (i === 0 ? c[0].high - c[0].low : Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close)));

/** Wilder's average true range. */
export function atr(c: Candle[], n = 14): number[] {
  const out = nan(c.length);
  if (c.length <= n) return out;
  let prev = 0;
  for (let i = 1; i <= n; i++) prev += trueRange(c, i);
  prev /= n;
  out[n] = prev;
  for (let i = n + 1; i < c.length; i++) {
    prev = (prev * (n - 1) + trueRange(c, i)) / n;
    out[i] = prev;
  }
  return out;
}

/** Wilder's directional movement: +DI, -DI and ADX (period n). ADX needs 2n-1 bars. */
export function dmi(c: Candle[], n = 14): { adx: number[]; plusDi: number[]; minusDi: number[] } {
  const len = c.length;
  const adx = nan(len);
  const plusDi = nan(len);
  const minusDi = nan(len);
  if (len <= n) return { adx, plusDi, minusDi };
  let trS = 0;
  let pS = 0;
  let mS = 0;
  let adxS = NaN;
  const dx: number[] = [];
  for (let i = 1; i < len; i++) {
    const tr = trueRange(c, i);
    const up = c[i].high - c[i - 1].high;
    const dn = c[i - 1].low - c[i].low;
    const p = up > dn && up > 0 ? up : 0;
    const m = dn > up && dn > 0 ? dn : 0;
    if (i <= n) {
      trS += tr;
      pS += p;
      mS += m;
      if (i < n) continue;
    } else {
      trS = trS - trS / n + tr;
      pS = pS - pS / n + p;
      mS = mS - mS / n + m;
    }
    plusDi[i] = trS > 0 ? (100 * pS) / trS : 0;
    minusDi[i] = trS > 0 ? (100 * mS) / trS : 0;
    const sum = plusDi[i] + minusDi[i];
    dx.push(sum > 0 ? (100 * Math.abs(plusDi[i] - minusDi[i])) / sum : 0);
    if (dx.length === n) adxS = dx.reduce((a, b) => a + b, 0) / n;
    else if (dx.length > n) adxS = (adxS * (n - 1) + dx[dx.length - 1]) / n;
    if (dx.length >= n) adx[i] = adxS;
  }
  return { adx, plusDi, minusDi };
}

/** Bollinger bands (Murphy ch. 9): mean +/- k population standard deviations. Murphy's "95% inside 2 sd" holds only for normal data (vault note). */
export function bollinger(closes: number[], n = 20, k = 2): { mid: number[]; upper: number[]; lower: number[]; pctB: number[]; bandwidth: number[] } {
  const mid = sma(closes, n);
  const upper = nan(closes.length);
  const lower = nan(closes.length);
  const pctB = nan(closes.length);
  const bandwidth = nan(closes.length);
  for (let i = n - 1; i < closes.length; i++) {
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(v / n);
    upper[i] = mid[i] + k * sd;
    lower[i] = mid[i] - k * sd;
    pctB[i] = upper[i] > lower[i] ? (closes[i] - lower[i]) / (upper[i] - lower[i]) : NaN;
    bandwidth[i] = mid[i] !== 0 ? (upper[i] - lower[i]) / mid[i] : NaN;
  }
  return { mid, upper, lower, pctB, bandwidth };
}

/** Rate of change in percent over n bars (Murphy ch. 10). */
export function roc(closes: number[], n = 10): number[] {
  const out = nan(closes.length);
  for (let i = n; i < closes.length; i++) out[i] = closes[i - n] !== 0 ? (100 * (closes[i] - closes[i - n])) / closes[i - n] : NaN;
  return out;
}

/** Stochastic %K (Murphy ch. 10): where the close sits in the last n bars' high-low range, 0-100. */
export function stochasticK(c: Candle[], n = 14): number[] {
  const out = nan(c.length);
  for (let i = n - 1; i < c.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      hi = Math.max(hi, c[j].high);
      lo = Math.min(lo, c[j].low);
    }
    out[i] = hi > lo ? (100 * (c[i].close - lo)) / (hi - lo) : NaN;
  }
  return out;
}

/**
 * Confirmed swing pivots (fractals) with the live engine's convention: a high strictly above the `span` bars before and at least as
 * high as the `span` bars after (lows mirrored). A pivot at index k is only CONFIRMED once bar k+span has closed, so `confirmedAt = k+span`;
 * a snapshot at bar i may only use pivots with confirmedAt <= i.
 */
export interface Pivot {
  index: number;
  confirmedAt: number;
  price: number;
}
export function pivots(c: Candle[], span = 2): { highs: Pivot[]; lows: Pivot[] } {
  const highs: Pivot[] = [];
  const lows: Pivot[] = [];
  for (let i = span; i < c.length - span; i++) {
    let hi = true;
    let lo = true;
    for (let j = 1; j <= span; j++) {
      if (!(c[i - j].high < c[i].high) || !(c[i + j].high <= c[i].high)) hi = false;
      if (!(c[i - j].low > c[i].low) || !(c[i + j].low >= c[i].low)) lo = false;
    }
    if (hi) highs.push({ index: i, confirmedAt: i + span, price: c[i].high });
    if (lo) lows.push({ index: i, confirmedAt: i + span, price: c[i].low });
  }
  return { highs, lows };
}
