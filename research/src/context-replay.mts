// Phase 08.3: offline, descriptive historical-context walk. Glue only: createReplay (development period only) ->
// describeMarket (technical statistics of completed candles) -> createMarketContext (separate categories, availability
// enforced). Fundamental, sentiment and intermarket categories show up as explicit "missing" unless the caller supplies
// independently verified observations (none exist in this repository). No signals, directions or parameters.
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import { createMarketContext, type Category, type ContextSnapshot, type Observation } from "./market-context.mts";
import { describeMarket } from "./market-stats.mts";
import { createReplay } from "./replay.mts";
import type { Series } from "./feed.mts";

/** Names expected but not available in this repository's data; reported as missing at every step. */
export const DEFAULT_EXPECTED: Partial<Record<Category, string[]>> = {
  fundamental: ["economic-calendar", "real-yield"],
  sentiment: ["positioning"],
  intermarket: ["usd-index"],
};

export interface ContextStep {
  /** Close time (UTC s) of the newest revealed candle. */
  now: number;
  context: ContextSnapshot;
}

export interface WalkOptions {
  /** Completed candles used for the technical statistics (default 500). */
  window?: number;
  /** Take a snapshot every `stride` revealed candles (default 100). */
  stride?: number;
  /** Independently verified observations; only those available by each step's time can appear. */
  external?: Observation[];
  expected?: Partial<Record<Category, string[]>>;
}

/** Technical observations from the existing descriptive statistics; insufficient statistics become explicit missing entries. */
export function technicalObservations(seen: ReturnType<ReturnType<typeof createReplay>["seen"]>, period: number, now: number): Observation[] {
  const s = describeMarket(seen, period, [1]);
  const base = { category: "technical" as const, source: `market-stats.describeMarket, last ${seen.length} completed candles`, observedAt: now, availableAt: now };
  const lim = ["descriptive statistics of a bid-based demo feed", "no direction or forecast implied"];
  const num = (name: string, v: number | { status: "insufficient"; reason: string }, extra: string[] = []): Observation =>
    typeof v === "number" ? { ...base, name, value: v, status: "available", limitations: [...lim, ...extra] } : { ...base, name, value: null, status: "missing", limitations: [...lim, v.reason] };
  const vol = s.volatility;
  return [
    num("log-return-sd", vol.status === "ok" ? vol.sdLogReturn : vol),
    num("mean-range-over-close", vol.status === "ok" ? vol.meanRangeOverClose : vol),
    num("autocorrelation-lag1", s.autocorrelation[1].returns),
    num("gaps-in-window", s.gaps.gaps, ["gaps include scheduled market closures"]),
  ];
}

export function walkContext(series: Series, cutEpoch: number, opts: WalkOptions = {}): ContextStep[] {
  const { window = 500, stride = 100, external = [], expected = DEFAULT_EXPECTED } = opts;
  if (!Number.isSafeInteger(window) || window < 2 || !Number.isSafeInteger(stride) || stride < 1) throw new Error("window must be >= 2 and stride >= 1 (integers)");
  const period = TIMEFRAME_SECONDS[series.tf];
  const replay = createReplay(series, cutEpoch);
  const out: ContextStep[] = [];
  let revealed = 0;
  while (replay.step()) {
    if (++revealed % stride) continue;
    const now = replay.now() as number;
    const seen = replay.seen().slice(-window);
    const ctx = createMarketContext([...technicalObservations(seen, period, now), ...external], expected);
    out.push({ now, context: ctx.atReplay(replay) });
  }
  return out;
}
