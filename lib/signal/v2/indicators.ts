/**
 * Indicators for engine v2, written here (not imported from the hash-pinned setups/ta.ts). Plain arrays,
 * same length as the input, NaN until the indicator has enough bars. Nothing reads a later bar.
 */
import type { Candle } from "../../types";

/** The mirror of a series: shorts are longs on the mirrored bars, so both sides follow identical rules. */
export const mirror = (b: Candle[]): Candle[] => b.map((c) => ({ time: c.time, open: -c.open, high: -c.low, low: -c.high, close: -c.close }));

/** EMA seeded with the SMA of the first n values (first value at index n-1). Linear, so ema(-x) = -ema(x). */
export function ema(values: number[], n: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (n < 1 || values.length < n) return out;
  let prev = 0;
  for (let k = 0; k < n; k++) prev += values[k];
  prev /= n;
  out[n - 1] = prev;
  const a = 2 / (n + 1);
  for (let k = n; k < values.length; k++) {
    prev = values[k] * a + prev * (1 - a);
    out[k] = prev;
  }
  return out;
}

/**
 * Wilder ATR(n) and ADX(n). ATR is first defined at index n, ADX at index 2n-1. Both are the same for a
 * series and its mirror (true range is symmetric; swapping +DM and -DM leaves DX unchanged).
 */
export function atrAdx(b: Candle[], n = 14): { atr: number[]; adx: number[] } {
  const len = b.length;
  const atr = new Array<number>(len).fill(NaN);
  const adx = new Array<number>(len).fill(NaN);
  if (len < 2 * n) return { atr, adx };
  const tr = (k: number) => Math.max(b[k].high - b[k].low, Math.abs(b[k].high - b[k - 1].close), Math.abs(b[k].low - b[k - 1].close));
  const plus = (k: number) => {
    const up = b[k].high - b[k - 1].high;
    const dn = b[k - 1].low - b[k].low;
    return up > dn && up > 0 ? up : 0;
  };
  const minus = (k: number) => {
    const up = b[k].high - b[k - 1].high;
    const dn = b[k - 1].low - b[k].low;
    return dn > up && dn > 0 ? dn : 0;
  };
  let trS = 0;
  let pS = 0;
  let mS = 0;
  for (let k = 1; k <= n; k++) {
    trS += tr(k);
    pS += plus(k);
    mS += minus(k);
  }
  const dx = (): number => {
    if (!(trS > 0)) return 0;
    const pi = (100 * pS) / trS;
    const mi = (100 * mS) / trS;
    return pi + mi === 0 ? 0 : (100 * Math.abs(pi - mi)) / (pi + mi);
  };
  atr[n] = trS / n;
  const dxs: number[] = [dx()]; // DX at index n
  for (let k = n + 1; k < len; k++) {
    trS = trS - trS / n + tr(k);
    pS = pS - pS / n + plus(k);
    mS = mS - mS / n + minus(k);
    atr[k] = trS / n;
    const d = dx();
    if (dxs.length < n) {
      dxs.push(d);
      if (dxs.length === n) adx[k] = dxs.reduce((s, v) => s + v, 0) / n;
    } else {
      adx[k] = (adx[k - 1] * (n - 1) + d) / n;
    }
  }
  return { atr, adx };
}
