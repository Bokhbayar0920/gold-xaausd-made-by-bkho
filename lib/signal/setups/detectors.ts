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
const avg = (b: Candle[], from: number, to: number, f: (c: Candle) => number) => {
  let s = 0;
  let n = 0;
  for (let k = Math.max(0, from); k <= to; k++) {
    s += f(b[k]);
    n++;
  }
  return n ? s / n : NaN;
};
const body = (c: Candle) => Math.abs(c.close - c.open);
const range = (c: Candle) => c.high - c.low;

/**
 * Murphy ch. 6 and Bulkowski ch. 21/34: a flag or pennant after "a sharp and
 * almost straight line move", completed by a close beyond the flag.
 *   pole     at most 12 bars, at least 3 ATR tall (my rule), 60%+ up bars (my rule)
 *   flag     3-15 bars below the pole top, retracing at most half the pole
 *            (Murphy: corrections take a third to a half)
 *   trigger  the first close above the flag's highest high
 *   stop     below the flag's low
 *   target   Bulkowski's measure rule: flag low + pole height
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
    if (!best || height > best.height) best = { pattern: "flag", stopAnchor: flagLow, target: flagLow + height, height };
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

/**
 * Brooks's strong bull trend bar: real body at least the recent average, close in the top
 * quarter. Big is good here: "the larger the bar, the more likely the breakout will succeed".
 */
const strongBull = (b: Candle[], k: number) => {
  if (k < 21) return false;
  const c = b[k];
  return c.close > c.open && body(c) >= avg(b, k - 20, k - 1, body) && c.high - c.close <= 0.25 * range(c);
};

/**
 * Brooks ch. 2 and 7: a strong breakout spike (3+ strong bull bars through
 * the prior 20-bar high and the 20 EMA), a 1-2 bar first pullback that
 * stays above the breakout point, then a close above the pullback bar
 * (High 1). Not after a buy climax: the spike must start from a pause, not
 * from a run already more than 3 ATR deep over the prior 20 bars (my rule).
 * Stop below the pullback; target the spike's measured move: close of the
 * last spike bar + (that close − the first spike bar's open).
 */
export const spikeHigh1: Detector = (b, i, x) => {
  for (const pullLen of [1, 2]) {
    const sig = i - 1; // the last pullback bar is the signal bar
    const t = i - 1 - pullLen; // the last spike bar
    if (t < 25) continue;
    let pulls = true;
    for (let k = t + 1; k <= sig; k++) if (!(b[k].low < b[k - 1].low)) pulls = false;
    if (!pulls) continue;
    if (!(b[i].close > b[sig].high)) continue;
    if (pullLen === 2 && b[sig].close > b[sig - 1].high) continue; // the first close above the pullback is bar i
    let s = t;
    while (s - 1 > 21 && strongBull(b, s - 1)) s--;
    if (!strongBull(b, t) || t - s + 1 < 3) continue;
    if (b[s - 1].close - b[s - 21].close > 3 * x.atr[s - 1]) continue; // already a climactic run
    const breakout = maxHigh(b, s - 20, s - 1);
    if (!(b[t].close > breakout && b[t].close > x.ema20[t])) continue;
    const pullLow = minLow(b, t + 1, sig);
    if (!(pullLow > breakout)) continue;
    const height = b[t].close - b[s].open;
    return { pattern: "spike-high1", stopAnchor: pullLow, target: b[t].close + height };
  }
  return null;
};

/**
 * Brooks ch. 17 and 25: in an uptrend, a two-legged pullback (High 1 fails,
 * then High 2) that reaches the 20-bar EMA. The trigger bar closes above the
 * signal bar, which closed in its upper half. Stop below the signal bar;
 * target leg 1 = leg 2: pullback low + (B − A).
 */
export const high2Ema: Detector = (b, i, x) => {
  if (i < 62) return null;
  const sig = i - 1;
  if (!(b[i].close > b[sig].high)) return null;
  if (b[sig].close < (b[sig].high + b[sig].low) / 2) return null;
  let top = i - 30;
  for (let k = i - 29; k <= i - 2; k++) if (b[k].high > b[top].high) top = k;
  if (top > i - 4) return null; // a real pullback, at least 3 bars
  let start = top - 30;
  for (let k = top - 29; k < top; k++) if (b[k].low < b[start].low) start = k;
  const leg = b[top].high - b[start].low;
  if (!(leg >= 2 * x.atr[top])) return null;
  // Bar counting: a High is a bar above the prior bar's high after a pullback bar.
  let highs = 0;
  let down = false;
  for (let k = top + 1; k < i; k++) {
    if (b[k].low < b[k - 1].low) down = true;
    if (b[k].high > b[k - 1].high && down) {
      highs++;
      down = false;
    }
  }
  if (highs !== 1 || !down) return null; // bar i is the second High
  const low = minLow(b, top + 1, sig);
  if (!(low > b[start].low)) return null;
  let touched = false;
  for (let k = top + 1; k <= sig; k++) if (b[k].low <= x.ema20[k] + 0.1 * x.atr[k]) touched = true;
  if (!touched) return null;
  return { pattern: "high2-ema", stopAnchor: b[sig].low, target: low + leg };
};

export const DETECTORS: Detector[] = [flag, falseBreakout, perfectOrder, spikeHigh1, high2Ema];
