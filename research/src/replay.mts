// Phase 06.3: offline educational candle replay. Reveals COMPLETED development-period candles one at a time. The series is
// cut with the existing developmentSeries() before the replay is built, so the sealed period and any bar still open at the
// cut are unreachable from here. No signals, no strategy; reads nothing itself (the caller passes a Series from feed.mts).
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import type { Candle } from "../../lib/types.ts";
import type { Series } from "./feed.mts";
import { developmentSeries } from "./seal.mts";

export interface Replay {
  /** Reveal the next completed candle, or null when the development period is exhausted. */
  step(): Candle | null;
  /** Copy of the candles revealed so far; mutating it changes nothing. */
  seen(): Candle[];
  /** Close time (UTC s) of the newest revealed candle, or null before the first step. */
  now(): number | null;
  done(): boolean;
  reset(): void;
}

export function createReplay(series: Series, cutEpoch: number): Replay {
  if (!Number.isFinite(cutEpoch)) throw new Error("cutEpoch must be finite");
  series.candles.forEach((c, i) => {
    if (!Number.isFinite(c.time) || (i > 0 && c.time <= series.candles[i - 1].time)) throw new Error(`candle ${i}: time must be finite and strictly increasing (input is never re-sorted)`);
  });
  const period = TIMEFRAME_SECONDS[series.tf];
  const dev = developmentSeries(series, cutEpoch, period).candles.map((c) => ({ ...c })); // private copy, cut at the sealed boundary
  let n = 0;
  return {
    step: () => (n < dev.length ? { ...dev[n++] } : null),
    seen: () => dev.slice(0, n).map((c) => ({ ...c })),
    now: () => (n ? dev[n - 1].time + period : null),
    done: () => n >= dev.length,
    reset: () => {
      n = 0;
    },
  };
}
