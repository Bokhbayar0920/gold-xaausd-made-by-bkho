// Deep Research Engine, layer L3 (analyzers): shared per-series precomputation and the as-of rule.
// An analyzer snapshot at bar i uses bars 0..i only (closed bars), which tests/deep-analyzers.test.mts checks by truncation: the
// snapshot of a series cut after bar i equals the snapshot of the full series at bar i.
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import type { DeepSeries } from "./gate.mts";
import { atr, bollinger, dmi, ema, macd, pivots, roc, rsi, stochasticK, type Pivot } from "./indicators.mts";

export interface Prepared {
  s: DeepSeries;
  periodSec: number;
  closes: number[];
  atr14: number[];
  adx14: number[];
  plusDi14: number[];
  minusDi14: number[];
  ema20: number[];
  ema50: number[];
  rsi14: number[];
  macdLine: number[];
  macdHist: number[];
  bollPctB: number[];
  bollBandwidth: number[];
  roc10: number[];
  stochK14: number[];
  /** ATR(14) as a percent of the close. */
  atrPct: number[];
  pivHighs: Pivot[];
  pivLows: Pivot[];
}

export function prepare(s: DeepSeries): Prepared {
  const periodSec = (TIMEFRAME_SECONDS as Record<string, number>)[s.tf];
  if (!periodSec) throw new Error(`unknown timeframe ${s.tf}`);
  const closes = s.candles.map((c) => c.close);
  const a = atr(s.candles, 14);
  const d = dmi(s.candles, 14);
  const m = macd(closes);
  const b = bollinger(closes, 20, 2);
  const p = pivots(s.candles, 2);
  return {
    s,
    periodSec,
    closes,
    atr14: a,
    adx14: d.adx,
    plusDi14: d.plusDi,
    minusDi14: d.minusDi,
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    rsi14: rsi(closes, 14),
    macdLine: m.line,
    macdHist: m.hist,
    bollPctB: b.pctB,
    bollBandwidth: b.bandwidth,
    roc10: roc(closes, 10),
    stochK14: stochasticK(s.candles, 14),
    atrPct: closes.map((c, i) => (Number.isFinite(a[i]) && c !== 0 ? (100 * a[i]) / c : NaN)),
    pivHighs: p.highs,
    pivLows: p.lows,
  };
}

/** Index of the last bar that had CLOSED at `asOfEpoch` (open + period <= asOf), or -1. */
export function indexAsOf(s: DeepSeries, asOfEpoch: number): number {
  const period = (TIMEFRAME_SECONDS as Record<string, number>)[s.tf];
  let lo = 0;
  let hi = s.candles.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s.candles[mid].time + period <= asOfEpoch) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** NaN and infinities become null (JSON has no NaN; "not computable yet" must stay distinguishable from 0). */
export const num = (x: number | null | undefined, digits = 6): number | null => (x === undefined || x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** digits) / 10 ** digits);

/** Gaps shorter than a weekend but longer than one period inside the last `bars` bars (a hole in the chain, not a scheduled closure). */
export function holesInLast(p: Prepared, i: number, bars = 50): number {
  let holes = 0;
  for (let k = Math.max(1, i - bars + 1); k <= i; k++) {
    const gap = p.s.candles[k].time - p.s.candles[k - 1].time;
    if (gap > p.periodSec && gap < 30 * 3600) holes++;
  }
  return holes;
}
