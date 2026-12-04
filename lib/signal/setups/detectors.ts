/**
 * Pattern detectors. Each one answers: "did bar i close as the entry trigger
 * of this setup?" for a LONG trade, using only bars up to i. Shorts run the
 * same detectors on the mirrored series (ta.ts mirror), so both sides follow
 * identical rules.
 *
 * A detector returns where the stop is anchored (the structure it hides
 * behind) and the target the source book prescribes, or null for "2 x risk"
 * (Lien's rule). The engine adds the spread and the stop buffer, applies
 * the trend gates and the 2:1 filter.
 *
 * Numbers marked (my rule) turn a book's wording into something a computer
 * can check; everything else is the book's own rule.
 */
import type { Candle } from "../../types";
import type { SetupPattern } from "./types";

export interface Ctx {
  atr: number[];
  ema20: number[];
  sma10: number[];
  sma20: number[];
  sma50: number[];
  sma100: number[];
  sma200: number[];
}

export interface RawSetup {
  pattern: SetupPattern;
  /** Structure the stop sits beyond (the engine subtracts the buffer). */
  stopAnchor: number;
  /** The book's target, or null for "twice the risk". */
  target: number | null;
}

export type Detector = (b: Candle[], i: number, x: Ctx) => RawSetup | null;

const maxHigh = (b: Candle[], from: number, to: number) => {
  let m = -Infinity;
  for (let k = Math.max(0, from); k <= to; k++) m = Math.max(m, b[k].high);
  return m;
};
const minLow = (b: Candle[], from: number, to: number) => {
  let m = Infinity;
  for (let k = Math.max(0, from); k <= to; k++) m = Math.min(m, b[k].low);
  return m;
};

/**
 * Murphy ch. 6: a flag or pennant after "a sharp and
 * almost straight line move", completed by a close beyond the flag.
 *   pole     at most 12 bars, at least 3 ATR tall (my rule), 60%+ up bars (my rule)
 *   flag     3-15 bars below the pole top, retracing at most half the pole
 *            (Murphy: corrections take a third to a half)
 *   trigger  the first close above the flag's highest high
 *   stop     below the flag's low
 *   target   Murphy's measuring implication: the pole's height projected from the breakout point
 *            of the flag (its upper line, here the flag's highest high)
 */
export const flag: Detector = (b, i, x) => {
  let best: (RawSetup & { height: number }) | null = null;
  for (let len = 3; len <= 15; len++) {
    const p = i - 1 - len; // the pole top
    if (p < 14) break;
    const top = b[p].high;
    const flagHigh = maxHigh(b, p + 1, i - 1);
    if (flagHigh > top) continue;
    let a = p - 12;
    for (let k = p - 11; k < p; k++) if (b[k].low < b[a].low) a = k;
    if (p - a < 2) continue;
    if (maxHigh(b, a, p - 1) >= top) continue; // the pole ends at its peak
    const height = top - b[a].low;
    if (!(height >= 3 * x.atr[p])) continue;
    let ups = 0;
    for (let k = a + 1; k <= p; k++) if (b[k].close > b[k].open) ups++;
    if (ups < 0.6 * (p - a)) continue;
    const flagLow = minLow(b, p + 1, i - 1);
    if (top - flagLow > 0.5 * height) continue;
    if (!(b[i].close > flagHigh)) continue;
    if (!best || height > best.height) best = { pattern: "flag", stopAnchor: flagLow, target: flagHigh + height, height };
  }
  return best && { pattern: best.pattern, stopAnchor: best.stopAnchor, target: best.target };
};

/**
 * Lien, "Filtering False Breakouts": a new 20-bar high, a reversal to a
 * 2-bar low within 3 bars (weak hands flushed out), then a close back above
 * the 20-bar high within 3 bars of that low. Stop below the shakeout low;
 * Lien's fixed exit: twice the risk.
 */
export const falseBreakout: Detector = (b, i) => {
  for (let j = i - 1; j >= i - 3 && j >= 23; j--) {
    if (!(b[j].low < b[j - 1].low)) continue; // the 2-bar low
    for (let k = j - 1; k >= j - 3 && k >= 21; k--) {
      const high20 = b[k].high;
      if (!(high20 > maxHigh(b, k - 20, k - 1))) continue; // new 20-bar high at k
      if (maxHigh(b, k + 1, i - 1) > high20) continue; // and still the high since
      const shakeout = minLow(b, k + 1, j);
      if (minLow(b, j + 1, i) < shakeout) continue;
      if (!(b[i].close > high20)) continue;
      let first = true;
      for (let m = j + 1; m < i; m++) if (b[m].close > high20) first = false;
      if (!first) continue;
      return { pattern: "false-breakout", stopAnchor: shakeout, target: null };
    }
  }
  return null;
};

/**
 * Lien, "Perfect Order": the 10, 20, 50, 100 and 200-bar SMAs stacked in
 * order. Enter five bars after it first forms, if it still holds. Stop at the
 * formation bar's low; fixed target twice the risk (Lien exits when the order
 * breaks, which a fixed setup can't do).
 */
export const perfectOrder: Detector = (b, i, x) => {
  const f = i - 5;
  if (f < 1) return null;
  const holds = (k: number) =>
    x.sma10[k] > x.sma20[k] && x.sma20[k] > x.sma50[k] && x.sma50[k] > x.sma100[k] && x.sma100[k] > x.sma200[k];
  if (!holds(f) || holds(f - 1)) return null;
  for (let k = f + 1; k <= i; k++) if (!holds(k)) return null;
  return { pattern: "perfect-order", stopAnchor: b[f].low, target: null };
};

export const DETECTORS: Detector[] = [flag, falseBreakout, perfectOrder];
