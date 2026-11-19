/**
 * Market Activity (supplementary, informational): observable events on closed bars, with their levels,
 * status and measured reliability. NOT signals: nothing here is a BUY or SELL, nothing is alerted, and
 * nothing feeds the production verdict or the multi-regime engine. See docs/market-activity.md.
 */
import type { ChartTimeframe } from "../../candles";

export type ActivityKind = "liquidity-sweep" | "rejection" | "momentum-shift" | "range-edge" | "volatility-expansion";

export type ActivityStatus = "developing" | "confirmed" | "invalidated" | "expired";

export interface ActivityEvent {
  /** "<kind>:<tf>:<bar open time>:<a|b>" (a/b: which side of the market the event happened on). */
  id: string;
  kind: ActivityKind;
  tf: ChartTimeframe;
  /** UTC ISO: the close of the bar that showed it. */
  detectedAt: string;
  status: ActivityStatus;
  /** When the status last changed (UTC ISO). */
  statusAt: string;
  /** Close of the detection bar. */
  detectionPrice: number;
  /** The level the event happened at (the swept high / low, the range edge, the broken range, the EMA). */
  referenceLevel: number;
  /** A trade beyond this level cancels the observation (status "invalidated"). */
  invalidationLevel: number;
  /** Plain description of what was observed (no direction call). */
  description: string;
  /** What would cancel it, in words. */
  invalidation: string;
  /** How many near-identical events were merged into this one (same kind, timeframe and level). */
  merged: number;
  /**
   * Internal only, for de-duplication, the two-way state and the statistics: which way the observation
   * would point IF it worked (1 / −1). Never shown as a recommendation; stripped from the Free view.
   */
  lean: 1 | -1;
}

/** Measured reliability of one event type over the bars the server loaded. */
export interface ActivityStat {
  kind: ActivityKind;
  tf: ChartTimeframe;
  /** Past events whose follow-through window is complete. */
  sample: number;
  /** How often price moved `raceDollars` in the event's implied direction before the same amount against. */
  hitRate: number | null;
  /** Always 0.5: the random baseline of a symmetric race. */
  baseline: 0.5;
  /** Net $ per event of the symmetric race after costs (+race / −race, minus costs): a measurement, not a strategy. */
  netPerEvent: number | null;
  raceDollars: number;
  costDollars: number;
  /** First and last event time in the sample (UTC ISO). */
  from: string | null;
  to: string | null;
}

/** Rapidly alternating opposite events on one chart, shown as one state instead of a list of flips. */
export interface TwoWayState {
  tf: ChartTimeframe;
  since: string;
  until: string;
  events: number;
  kinds: ActivityKind[];
  /** The price span the alternating events covered. */
  low: number;
  high: number;
}

export interface MarketActivity {
  status: "ok" | "unavailable";
  generatedAt: string;
  /** Recent events (newest first), after de-duplication and cooldown; two-way members are listed in `twoWay`. */
  events: ActivityEvent[];
  twoWay: TwoWayState[];
  stats: ActivityStat[];
  /** How the statistics were measured (shown under the table). */
  method: string;
}

/** Free view: what happened and when, no price levels and no implied direction. */
export interface PreviewMarketActivity {
  status: MarketActivity["status"];
  generatedAt: string;
  locked: true;
  events: Pick<ActivityEvent, "id" | "kind" | "tf" | "detectedAt" | "status" | "statusAt" | "merged">[];
  twoWay: Omit<TwoWayState, "low" | "high">[];
  stats: ActivityStat[];
  method: string;
}
