/**
 * Context added to every setup after its module found it (live and in the backtest alike): the daily
 * chart's 50-EMA slope at the moment the trigger bar closed. Only daily bars that had CLOSED by then
 * are read, so nothing from the future leaks in.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { ChartInput } from "./setup";
import type { Candidate } from "./types";

const SLOPE_BARS = 5;

/** Direction of the daily 50-EMA over the last 5 closed daily bars at time t (unix seconds). */
export function dailyDirAt(charts: Partial<Record<ChartTimeframe, ChartInput>>, t: number): number {
  const d = charts["1D"];
  if (!d) return 0;
  const period = TIMEFRAME_SECONDS["1D"];
  let lo = 0;
  let hi = d.closed - 1;
  let found = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (d.bars[m].time + period <= t) {
      found = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (found < SLOPE_BARS) return 0;
  const e = d.pair.long.ema50;
  const slope = e[found] - e[found - SLOPE_BARS];
  return Number.isFinite(slope) ? (slope > 0 ? 1 : slope < 0 ? -1 : 0) : 0;
}

/** The candidate with its setup annotated (a new object; the module's own setup isn't mutated). */
export function annotate(c: Candidate, tf: ChartTimeframe, charts: Partial<Record<ChartTimeframe, ChartInput>>): Candidate {
  const chart = charts[tf];
  if (!chart) return c;
  const closeAt = chart.bars[c.index].time + TIMEFRAME_SECONDS[tf];
  return { ...c, setup: { ...c.setup, dailyDir: dailyDirAt(charts, closeAt) } };
}
