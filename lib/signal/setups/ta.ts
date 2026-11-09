/**
 * Indicators for the setup engine, over arrays of candles (oldest first).
 * Every series has the same length as its input; values that need more
 * history than exists are NaN.
 */
import type { Candle } from "../../types";

export function sma(values: number[], n: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function ema(values: number[], n: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  const k = 2 / (n + 1);
  let e = NaN;
  for (let i = 0; i < values.length; i++) {
    e = Number.isNaN(e) ? values[i] : values[i] * k + e * (1 - k);
    if (i >= n - 1) out[i] = e;
  }
  return out;
}

export interface Dmi {
  adx: number[];
  plusDi: number[];
  minusDi: number[];
  /** Wilder's average true range. */
  atr: number[];
}

/**
 * Wilder's Directional Movement (ADX, +DI, -DI) and ATR, period n. Lien and
 * Murphy both use ADX to tell trends from ranges: rising and above 20 means
 * a trend worth trading with.
 */
export function dmi(c: Candle[], n = 14): Dmi {
  const len = c.length;
  const adx = new Array<number>(len).fill(NaN);
  const plusDi = new Array<number>(len).fill(NaN);
  const minusDi = new Array<number>(len).fill(NaN);
  const atr = new Array<number>(len).fill(NaN);
  if (len <= n) return { adx, plusDi, minusDi, atr };

  let trS = 0;
  let pS = 0;
  let mS = 0;
  let adxS = NaN;
  const dx: number[] = [];
  for (let i = 1; i < len; i++) {
    const tr = Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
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
    atr[i] = trS / n;
    plusDi[i] = trS > 0 ? (100 * pS) / trS : 0;
    minusDi[i] = trS > 0 ? (100 * mS) / trS : 0;
    const sum = plusDi[i] + minusDi[i];
    dx.push(sum > 0 ? (100 * Math.abs(plusDi[i] - minusDi[i])) / sum : 0);
    if (dx.length === n) adxS = dx.reduce((a, b) => a + b, 0) / n;
    else if (dx.length > n) adxS = (adxS * (n - 1) + dx[dx.length - 1]) / n;
    if (dx.length >= n) adx[i] = adxS;
  }
  return { adx, plusDi, minusDi, atr };
}

/** The same bars seen upside down: a short setup is a long setup on the mirror image. */
export const mirror = (c: Candle[]): Candle[] =>
  c.map((b) => ({ time: b.time, open: -b.open, high: -b.low, low: -b.high, close: -b.close }));
