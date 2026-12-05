// Phase 07.1: offline DESCRIPTIVE statistics of completed candles (returns, volatility, autocorrelation, data gaps).
// Describes the past only: no prediction, signal, filter or rule. Feed it completed development-period candles, e.g.
// createReplay(...).seen() from replay.mts. Adjacent-bar returns are formed only across contiguous bars (time step == one
// period); a gap, an invalid bar or an out-of-order bar breaks the chain. Too little data is reported, never guessed.
import { mean, quantile } from "./stats.mts";
import type { Candle } from "../../lib/types.ts";

export const MIN_RETURNS = 30;
export const MIN_PAIRS = 30;

export type Insufficient = { status: "insufficient"; reason: string };

export interface GapStats {
  bars: number;
  invalidBars: number;
  outOfOrderBars: number;
  contiguousRuns: number;
  gaps: number;
  missingBars: number;
  largestGapBars: number;
}

export interface Distribution {
  status: "ok";
  n: number;
  mean: number;
  sd: number;
  skew: number;
  excessKurtosis: number;
  quantiles: { min: number; p01: number; p05: number; p25: number; p50: number; p75: number; p95: number; p99: number; max: number };
}

export interface Volatility {
  status: "ok";
  sdLogReturn: number;
  meanAbsLogReturn: number;
  meanRangeOverClose: number;
}

export interface MarketStats {
  gaps: GapStats;
  returnsUsed: number;
  distribution: Distribution | Insufficient;
  volatility: Volatility | Insufficient;
  /** Pearson autocorrelation of log returns / absolute log returns by lag; only pairs inside one contiguous run. */
  autocorrelation: Record<number, { returns: number | Insufficient; absReturns: number | Insufficient; pairs: number }>;
}

interface Ret {
  r: number;
  run: number;
  idx: number;
}

/** Relative variance below this fraction of the mean square is treated as zero (floating-point noise). */
const NEGLIGIBLE = 1e-18;

/** Bar range over close for validated positive finite prices: high >= low keeps high - low finite; Infinity only if the true ratio overflows. */
export function rangeOverClose(c: Candle): number {
  return (c.high - c.low) / c.close;
}

/** Mean of finite values that cannot overflow: average the values divided by the largest one, then rescale. */
function stableMean(x: number[]): number {
  const top = x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  return top > 0 ? top * mean(x.map((v) => v / top)) : 0;
}

/**
 * Numeric input contract.
 * - time: finite, |time| <= MAX_ABS_TIME seconds (1e12, about year 33658). Differences are then <= 2e12, exactly representable,
 *   and because accepted times strictly increase, total missing bars <= 2e12 / MIN_PERIOD: no overflow or precision loss.
 * - period (seconds): finite, MIN_PERIOD <= period <= MAX_PERIOD, else describeMarket throws.
 * - prices: finite and > 0 with low <= open <= high and low <= close <= high, and a representable (high-low)/close.
 * - lags: positive safe integers, else describeMarket throws.
 * A bar violating its part of the contract is counted in invalidBars and breaks continuity.
 * Output contract: a statistic with status "ok" or a plain number is always finite; otherwise it is { status: "insufficient" }.
 */
export const MAX_ABS_TIME = 1e12;
export const MIN_PERIOD = 1;
export const MAX_PERIOD = 1e9;

const valid = (c: Candle) =>
  Number.isFinite(c.time) &&
  Math.abs(c.time) <= MAX_ABS_TIME &&
  [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0) &&
  c.low <= c.open && c.open <= c.high && c.low <= c.close && c.close <= c.high &&
  Number.isFinite(rangeOverClose(c));

const allFinite = (...v: number[]) => v.every(Number.isFinite);
const NOT_REPRESENTABLE: Insufficient = { status: "insufficient", reason: "result not representable as a finite number" };

/** Divides by the largest magnitude so squares neither overflow nor underflow; scale 0 means all values are zero. */
function scaled(x: number[]): { y: number[]; scale: number } {
  const scale = x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  return { y: scale > 0 ? x.map((v) => v / scale) : x.map(() => 0), scale };
}

/** Sum of squared deviations of already-scaled values, and whether it is zero or numerically negligible. */
function spread(y: number[]): { m: number; ss: number; degenerate: boolean } {
  const m = mean(y);
  const ss = y.reduce((a, v) => a + (v - m) ** 2, 0);
  const total = y.reduce((a, v) => a + v * v, 0);
  return { m, ss, degenerate: !(ss > NEGLIGIBLE * total) };
}

export function describeMarket(candles: Candle[], period: number, lags: number[] = [1, 2, 3, 5]): MarketStats {
  if (!Number.isFinite(period) || period < MIN_PERIOD || period > MAX_PERIOD) throw new Error(`period must be finite and within [${MIN_PERIOD}, ${MAX_PERIOD}] seconds`);
  for (const lag of lags) if (!Number.isSafeInteger(lag) || lag < 1) throw new Error("lags must be positive safe integers");
  const gaps: GapStats = { bars: candles.length, invalidBars: 0, outOfOrderBars: 0, contiguousRuns: 0, gaps: 0, missingBars: 0, largestGapBars: 0 };
  const rets: Ret[] = [];
  const ranges: number[] = [];
  let prev: Candle | null = null;
  let run = 0;
  let idx = 0;
  let broken = false; // a discarded bar was seen since the last accepted bar: the chain must not continue across it
  for (const c of candles) {
    if (!valid(c)) {
      gaps.invalidBars++; // dropped; breaks continuity
      broken = true;
      continue;
    }
    if (prev && c.time <= prev.time) {
      gaps.outOfOrderBars++; // duplicate or stale: never used (no look-ahead through unsorted input); breaks continuity
      broken = true;
      continue;
    }
    ranges.push(rangeOverClose(c));
    if (!prev) {
      gaps.contiguousRuns = run = 1;
    } else if (!broken && c.time - prev.time === period) {
      rets.push({ r: Math.log(c.close) - Math.log(prev.close), run, idx: idx++ });
    } else {
      if (c.time - prev.time !== period) {
        const missing = Math.max(0, Math.round((c.time - prev.time) / period) - 1);
        gaps.gaps++;
        gaps.missingBars += missing;
        gaps.largestGapBars = Math.max(gaps.largestGapBars, missing);
      }
      gaps.contiguousRuns = ++run;
      idx++; // keeps return indices non-adjacent across the break
    }
    broken = false;
    prev = c;
  }

  const x = rets.map((t) => t.r);
  const n = x.length;
  let distribution: MarketStats["distribution"] = { status: "insufficient", reason: `${n} usable returns < ${MIN_RETURNS}` };
  let volatility: MarketStats["volatility"] = distribution;
  if (n >= MIN_RETURNS) {
    const { y, scale } = scaled(x);
    const { m, ss, degenerate } = spread(y);
    const sd = degenerate ? 0 : Math.sqrt(ss / (n - 1)) * scale;
    const s = [...x].sort((a, b) => a - b);
    const q = (p: number) => quantile(s, p);
    if (degenerate) {
      distribution = { status: "insufficient", reason: "zero variance: skewness and kurtosis undefined" };
    } else {
      const mom = (k: number) => y.reduce((a, v) => a + (v - m) ** k, 0) / n;
      const d: Distribution = {
        status: "ok",
        n,
        mean: mean(x),
        sd,
        skew: mom(3) / mom(2) ** 1.5,
        excessKurtosis: mom(4) / mom(2) ** 2 - 3,
        quantiles: { min: s[0], p01: q(0.01), p05: q(0.05), p25: q(0.25), p50: q(0.5), p75: q(0.75), p95: q(0.95), p99: q(0.99), max: s[n - 1] },
      };
      distribution = allFinite(d.mean, d.sd, d.skew, d.excessKurtosis, ...Object.values(d.quantiles)) ? d : NOT_REPRESENTABLE;
    }
    const v: Volatility = { status: "ok", sdLogReturn: sd, meanAbsLogReturn: mean(x.map(Math.abs)), meanRangeOverClose: stableMean(ranges) };
    volatility = allFinite(v.sdLogReturn, v.meanAbsLogReturn, v.meanRangeOverClose) ? v : NOT_REPRESENTABLE;
  }

  const autocorrelation: MarketStats["autocorrelation"] = {};
  for (const lag of lags) {
    const a: number[] = [];
    const b: number[] = [];
    for (let i = 0; i < rets.length; i++) {
      for (let j = i + 1; j < rets.length && rets[j].idx - rets[i].idx <= lag; j++) {
        if (rets[j].idx - rets[i].idx === lag && rets[j].run === rets[i].run) {
          a.push(rets[i].r);
          b.push(rets[j].r);
        }
      }
    }
    const corr = (u: number[], v: number[]): number | Insufficient => {
      if (u.length < MIN_PAIRS) return { status: "insufficient", reason: `${u.length} pairs < ${MIN_PAIRS}` };
      const su = scaled(u);
      const sv = scaled(v);
      const du = spread(su.y);
      const dv = spread(sv.y);
      if (du.degenerate || dv.degenerate) return { status: "insufficient", reason: "zero variance" };
      let sxy = 0;
      su.y.forEach((p, k) => {
        sxy += (p - du.m) * (sv.y[k] - dv.m);
      });
      const rho = sxy / Math.sqrt(du.ss * dv.ss);
      return Number.isFinite(rho) ? Math.max(-1, Math.min(1, rho)) : NOT_REPRESENTABLE;
    };
    autocorrelation[lag] = { returns: corr(a, b), absReturns: corr(a.map(Math.abs), b.map(Math.abs)), pairs: a.length };
  }
  return { gaps, returnsUsed: n, distribution, volatility, autocorrelation };
}
