/**
 * Technical indicators. Pure functions over plain arrays; each returns an
 * array aligned with its input, with NaN until the indicator has enough
 * data (its warm-up period).
 */
import type { Candle } from "../types";

export const last = <T>(xs: T[]): T | undefined => xs[xs.length - 1];

/** Exponential moving average, seeded with the simple average of the first n values. */
export function ema(values: number[], n: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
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

/** Relative Strength Index with Wilder's smoothing. */
export function rsi(closes: number[], n = 14): number[] {
  const out = new Array<number>(closes.length).fill(NaN);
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

/** MACD line, signal line and histogram. */
export function macd(closes: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => f[i] - s[i]);
  const firstValid = line.findIndex((v) => Number.isFinite(v));
  const sig = new Array<number>(closes.length).fill(NaN);
  if (firstValid >= 0) {
    const tail = ema(line.slice(firstValid), signal);
    tail.forEach((v, i) => (sig[firstValid + i] = v));
  }
  const hist = line.map((v, i) => v - sig[i]);
  return { line, signal: sig, hist };
}

/** Average True Range with Wilder's smoothing. */
export function atr(candles: Candle[], n = 14): number[] {
  const out = new Array<number>(candles.length).fill(NaN);
  if (candles.length <= n) return out;
  const tr = candles.map((c, i) =>
    i === 0
      ? c.high - c.low
      : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close)),
  );
  let prev = tr.slice(1, n + 1).reduce((s, v) => s + v, 0) / n;
  out[n] = prev;
  for (let i = n + 1; i < candles.length; i++) {
    prev = (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

/** Standard deviation of bar-to-bar close changes, in price units. */
export function closeChangeStdev(candles: Candle[]): number {
  const d = candles.slice(1).map((c, i) => c.close - candles[i].close);
  if (d.length < 2) return NaN;
  const mean = d.reduce((s, v) => s + v, 0) / d.length;
  return Math.sqrt(d.reduce((s, v) => s + (v - mean) ** 2, 0) / (d.length - 1));
}

export interface SwingPoint {
  time: number;
  price: number;
}

/**
 * Swing highs and lows (fractals): a bar whose high is strictly above the
 * `span` bars before it and at least as high as the `span` bars after it
 * (lows mirrored). The asymmetry means a flat stretch produces no swings
 * and a double top counts once, at its first bar. The newest `span` bars
 * can't qualify yet, since their right side hasn't printed.
 */
export function swings(candles: Candle[], span = 3): { highs: SwingPoint[]; lows: SwingPoint[] } {
  const highs: SwingPoint[] = [];
  const lows: SwingPoint[] = [];
  for (let i = span; i < candles.length - span; i++) {
    const left = candles.slice(i - span, i);
    const right = candles.slice(i + 1, i + span + 1);
    const c = candles[i];
    if (left.every((w) => w.high < c.high) && right.every((w) => w.high <= c.high)) {
      highs.push({ time: c.time, price: c.high });
    }
    if (left.every((w) => w.low > c.low) && right.every((w) => w.low >= c.low)) {
      lows.push({ time: c.time, price: c.low });
    }
  }
  return { highs, lows };
}
