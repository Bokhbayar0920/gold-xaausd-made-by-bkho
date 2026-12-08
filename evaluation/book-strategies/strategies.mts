// The six strategies of PROTOCOL.md, each as ONE closed-bar detector on a long-side series (a short runs on the mirrored series).
// A detector returns the stop for a trigger at bar i, or null. Offline research: not verified trading performance.
import type { Candle } from "../../lib/types.ts";
import { dmi, ema, sma } from "../../lib/signal/setups/ta.ts";

export interface Feat {
  b: Candle[];
  atr: number[];
  adx: number[];
  ema20: number[];
  sma10: number[];
  sma20: number[];
  sma50: number[];
  sma100: number[];
  sma200: number[];
  hist: number[];
  /** True where the SMA stack 10 > 20 > 50 > 100 > 200 holds. */
  stack: boolean[];
}

export function features(b: Candle[]): Feat {
  const close = b.map((c) => c.close);
  const d = dmi(b);
  const e12 = ema(close, 12);
  const e26 = ema(close, 26);
  const macd = e12.map((v, k) => v - e26[k]);
  const signal = ema(macd, 9);
  const sma10 = sma(close, 10);
  const sma20 = sma(close, 20);
  const sma50 = sma(close, 50);
  const sma100 = sma(close, 100);
  const sma200 = sma(close, 200);
  const stack = close.map((_, k) => sma10[k] > sma20[k] && sma20[k] > sma50[k] && sma50[k] > sma100[k] && sma100[k] > sma200[k]);
  return { b, atr: d.atr, adx: d.adx, ema20: ema(close, 20), sma10, sma20, sma50, sma100, sma200, hist: macd.map((v, k) => v - signal[k]), stack };
}

/** 0.1 ATR: the stand-in for the books' "10 pips" (FX pip distances do not carry over to gold). */
const M = 0.1;
const inside = (b: Candle[], k: number) => b[k].high <= b[k - 1].high && b[k].low >= b[k - 1].low;
const hi = (b: Candle[], a: number, z: number) => Math.max(...b.slice(Math.max(0, a), z + 1).map((c) => c.high));
const lo = (b: Candle[], a: number, z: number) => Math.min(...b.slice(Math.max(0, a), z + 1).map((c) => c.low));

export type Detector = (f: Feat, i: number) => number | null;

/** L1: Lien ch. 9 inside day breakout (pp. 125-126). */
const insideBreakout: Detector = (f, i) => {
  const { b, atr } = f;
  if (!(inside(b, i - 1) && inside(b, i - 2))) return null;
  if (!(b[i].close >= b[i - 1].high + M * atr[i])) return null;
  return b[i - 1].low - M * atr[i];
};

/** L2: Lien ch. 9 filtering false breakouts (pp. 132-133): 20-bar high, 2-bar low within 3 bars, the high retaken within 3 bars. */
const failedBreakout: Detector = (f, i) => {
  const { b, atr } = f;
  for (let h = i - 7; h <= i - 2; h++) {
    if (h < 20 || !(b[h].high >= hi(b, h - 19, h))) continue;
    const top = b[h].high;
    for (let l = h + 1; l <= Math.min(h + 3, i - 1); l++) {
      if (!(i - l <= 3 && b[l].low < Math.min(b[l - 1].low, b[l - 2].low))) continue;
      // The trigger is the first close above the 20-bar high after that low.
      if (!(b[i].close > top)) continue;
      let early = false;
      for (let k = h + 1; k < i; k++) if (b[k].close > top) early = true;
      if (early) continue;
      return lo(b, l, i) - M * atr[i];
    }
  }
  return null;
};

/** L3: Lien ch. 9 perfect order (pp. 138-140): the fifth bar after the stack first formed. */
const perfectOrder: Detector = (f, i) => {
  const { b, stack, adx } = f;
  if (!(stack[i] && adx[i] > 20 && adx[i] > adx[i - 1])) return null;
  const k0 = i - 5;
  if (k0 < 1 || stack[k0 - 1]) return null;
  for (let k = k0; k <= i; k++) if (!stack[k]) return null;
  return b[k0].low;
};

/** L4: Lien ch. 9 20-100 momentum (pp. 150-152). */
const momentum: Detector = (f, i) => {
  const { b, ema20, sma100, hist, atr } = f;
  const above = (k: number) => b[k].close > Math.max(ema20[k], sma100[k]) + M * atr[k];
  if (!(above(i) && !above(i - 1))) return null;
  if (!(hist[i] > 0)) return null;
  let turned = false;
  for (let k = i - 4; k <= i; k++) if (hist[k] > 0 && hist[k - 1] <= 0) turned = true;
  return turned ? b[i].low : null;
};

/** D1: Donnelly ch. 7 slingshot reversal: a prior 20-bar low breaks, then a close 0.10% back above it within 3 bars. */
const slingshot: Detector = (f, i) => {
  const { b } = f;
  for (let br = i - 3; br <= i - 1; br++) {
    if (br < 21) continue;
    const level = lo(b, br - 20, br - 1);
    if (!(b[br].low < level)) continue;
    const need = level * 1.001;
    if (!(b[i].close >= need)) continue;
    let early = false;
    for (let k = br; k < i; k++) if (b[k].close >= need) early = true;
    if (early) continue;
    return lo(b, br, i) - level * 0.001;
  }
  return null;
};

/** M1: Murphy ch. 5 double bottom confirmed by a close above the middle peak; Donnelly ch. 7 #6 puts the stop just beyond the bottoms. */
const doubleBottom: Detector = (f, i) => {
  const { b, atr } = f;
  const pivots: number[] = [];
  for (let k = Math.max(2, i - 60); k <= i - 3; k++) {
    if (b[k].low < Math.min(b[k - 1].low, b[k - 2].low, b[k + 1].low, b[k + 2].low)) pivots.push(k);
  }
  for (let q = pivots.length - 1; q >= 1; q--) {
    const c = pivots[q];
    const a = pivots[q - 1];
    if (c - a < 5 || c - a > 40) continue;
    if (Math.abs(b[a].low - b[c].low) > 0.5 * atr[i]) continue;
    const peak = hi(b, a + 1, c - 1);
    const bottom = Math.min(b[a].low, b[c].low);
    if (peak - bottom < 2 * atr[i]) continue;
    if (!(b[i].close > peak)) continue;
    let early = false;
    for (let k = c + 1; k < i; k++) if (b[k].close > peak) early = true;
    if (early) continue;
    return bottom - M * atr[i];
  }
  return null;
};

export const STRATEGIES: { id: string; label: string; source: string; detect: Detector }[] = [
  { id: "L1", label: "inside-bar breakout", source: "Lien ch. 9, pp. 125-126", detect: insideBreakout },
  { id: "L2", label: "failed-breakout (20/2/3)", source: "Lien ch. 9, pp. 132-133", detect: failedBreakout },
  { id: "L3", label: "perfect order", source: "Lien ch. 9, pp. 138-140", detect: perfectOrder },
  { id: "L4", label: "momentum 20-100", source: "Lien ch. 9, pp. 150-152", detect: momentum },
  { id: "D1", label: "slingshot reversal", source: "Donnelly ch. 7 #1", detect: slingshot },
  { id: "M1", label: "double bottom", source: "Murphy ch. 5; Donnelly ch. 7 #6", detect: doubleBottom },
];
