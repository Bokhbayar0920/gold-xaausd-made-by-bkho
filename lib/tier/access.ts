/**
 * Free vs Premium: the rules, and the server-side transformer that applies them to a setup.
 *
 * Pure (no I/O, type-only imports), so the browser can read the constants and the tests can run it
 * under plain Node. Who is Premium is decided on the server (lib/server/tier.ts); this file only
 * says what each tier may receive.
 *
 *   Premium  every setup the moment it triggers: entry, stop, target, R:R and the 8-timeframe
 *            breakdown, plus Telegram and push alerts.
 *   Free     a running setup younger than TIER_RULES.freeDelayMinutes shows only what fired and
 *            when (direction, pattern, timeframe, alignment summary). Its prices are not in the
 *            response at all, not hidden by CSS. Once it closes (stop or target touched) or the
 *            delay passes, its levels and result are revealed, so every call can be audited.
 *            The per-timeframe breakdown is Premium only. The individual-setup list covers the
 *            last TIER_RULES.freeHistoryDays days; the lifetime statistics are public to everyone.
 *
 * Nothing here changes how setups are found or priced (lib/signal/setups is untouched): this is
 * only about who may see what, and when.
 */
import type { ChartTimeframe } from "../candles";
import type { SetupPattern, SetupSide } from "../signal/setups/types";

export type PlanTier = "free" | "premium";
export const PLAN_TIERS: readonly PlanTier[] = ["free", "premium"];
export const isPlanTier = (v: unknown): v is PlanTier => v === "free" || v === "premium";

export const TIER_RULES = {
  /**
   * Free: a running setup's levels stay out of the response for this many minutes after its trigger
   * (inside the 30-60 minute delayed window), or until it closes, whichever comes first.
   */
  freeDelayMinutes: 45,
  /** Free: the individual-setup list goes back this many days. Lifetime statistics are not limited. */
  freeHistoryDays: 7,
} as const;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Display names of the patterns, as used in the feed and the alerts. */
export const SETUP_NAMES: Record<SetupPattern, string> = {
  flag: "Flag",
  "spike-high1": "Spike + High 1",
  "high2-ema": "High 2 at EMA",
  "false-breakout": "False breakout",
  "perfect-order": "Perfect order",
  "range-bounce": "Range bounce",
  fvg: "Fair Value Gap",
  "liquidity-sweep": "Liquidity Sweep",
  "asian-range": "Asian Range Breakout",
  "mean-reversion": "Mean Reversion",
  "volatility-expansion": "Volatility Expansion",
};

/**
 * One chart's trend as of a setup's trigger (lib/track/alignment.ts). "Aligned" means the chart
 * points the setup's way: the leading directional indicator (+DI for up, −DI for down) and the side
 * of the 20 EMA agree with the trade. "Strong" adds the Strict Trend strength test on that chart
 * (ADX above 25 and rising). Readings, not a forecast.
 */
export interface TimeframeAlignment {
  tf: ChartTimeframe;
  /** False when that chart's candles didn't cover the trigger time. */
  data: boolean;
  direction: "up" | "down" | "mixed" | null;
  aligned: boolean;
  strong: boolean;
  adx: number | null;
  adxRising: boolean;
  diLeader: "plus" | "minus" | null;
  emaSide: "above" | "below" | null;
  /** One English sentence with the readings above. */
  reason: string;
}

/** A recorded Strict Trend setup (public.setup_signals; lib/track/setup-track.ts). */
export interface SetupSignal {
  /** The engine's id: timeframe, pattern, side and trigger bar. */
  id: string;
  side: SetupSide;
  pattern: SetupPattern;
  tf: ChartTimeframe;
  directionTf: ChartTimeframe;
  /** UTC ISO: when the trigger bar closed. */
  triggeredAt: string;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  rewardToRisk: number;
  outcome: "open" | "win" | "loss";
  resolvedAt: string | null;
  /** Result in multiples of the risk: +R:R at the target, −1 at the stop. Null while open. */
  rMultiple: number | null;
  /** Which prices the levels are in, e.g. "MT5:XAUUSD". */
  priceBasis: string;
  /** The 8 charts (1m … 1W) as of the trigger. */
  breakdown: TimeframeAlignment[];
}

export interface AlignmentSummary {
  aligned: number;
  total: number;
  /** "8/8 Timeframes Aligned", "5/8 Timeframes Aligned", … */
  label: string;
}

/** What the API sends for one setup, after the tier rules. */
export interface TieredSignal {
  id: string;
  direction: "BUY" | "SELL";
  setupName: string;
  pattern: SetupPattern;
  tf: ChartTimeframe;
  directionTf: ChartTimeframe;
  detectedAt: string;
  /** "open": running, levels visible. "delayed": running, levels withheld (Free). "closed": stop or target touched. */
  status: "open" | "delayed" | "closed";
  statusLabel: string;
  /** True when this response withholds the levels. */
  locked: boolean;
  /** Free and locked: when the levels unlock at the latest (they also unlock as soon as it closes). */
  unlocksAt: string | null;
  entry: number | null;
  sl: number | null;
  tp: number | null;
  rr: number | null;
  outcome: "OPEN" | "WIN" | "LOSS";
  /** WIN/LOSS in R; null while open or locked. */
  resultR: number | null;
  resolvedAt: string | null;
  priceBasis: string;
  alignment: AlignmentSummary;
  /** Premium only: the 8 charts' readings. Always null for Free. */
  timeframeBreakdown: TimeframeAlignment[] | null;
}

export const DELAYED_STATUS_LABEL = `Delayed (Free Tier) — Unlocks after close / ${TIER_RULES.freeDelayMinutes}m`;

const fmtR = (r: number) => `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}R`;

export function alignmentSummary(breakdown: readonly TimeframeAlignment[]): AlignmentSummary {
  const total = 8;
  const aligned = Math.min(total, breakdown.filter((b) => b.data && b.aligned).length);
  return { aligned, total, label: `${aligned}/${total} Timeframes Aligned` };
}

/** Free and still withheld: running, and younger than the delay. */
export function isLockedForFree(signal: Pick<SetupSignal, "outcome" | "triggeredAt">, now: Date): boolean {
  if (signal.outcome !== "open") return false;
  const age = now.getTime() - Date.parse(signal.triggeredAt);
  // An unreadable timestamp stays locked rather than leaking.
  return !(age >= TIER_RULES.freeDelayMinutes * MINUTE_MS);
}

/**
 * The one place a setup is shaped for a tier. Builds the response field by field (never by
 * spreading the input), so a field added to SetupSignal later can't slip into Free responses.
 */
export function serializeSignalForTier(signal: SetupSignal, tier: PlanTier, now: Date = new Date()): TieredSignal {
  const locked = tier !== "premium" && isLockedForFree(signal, now);
  const closed = signal.outcome !== "open";
  const base = {
    id: signal.id,
    direction: signal.side === "long" ? ("BUY" as const) : ("SELL" as const),
    setupName: SETUP_NAMES[signal.pattern] ?? signal.pattern,
    pattern: signal.pattern,
    tf: signal.tf,
    directionTf: signal.directionTf,
    detectedAt: signal.triggeredAt,
    priceBasis: signal.priceBasis,
    alignment: alignmentSummary(signal.breakdown),
  };

  if (locked) {
    const unlocks = Date.parse(signal.triggeredAt) + TIER_RULES.freeDelayMinutes * MINUTE_MS;
    return {
      ...base,
      status: "delayed",
      statusLabel: DELAYED_STATUS_LABEL,
      locked: true,
      unlocksAt: Number.isFinite(unlocks) ? new Date(unlocks).toISOString() : null,
      entry: null,
      sl: null,
      tp: null,
      rr: null,
      outcome: "OPEN",
      resultR: null,
      resolvedAt: null,
      timeframeBreakdown: null,
    };
  }

  const outcome = signal.outcome === "win" ? ("WIN" as const) : signal.outcome === "loss" ? ("LOSS" as const) : ("OPEN" as const);
  const resultR = closed && signal.rMultiple !== null ? signal.rMultiple : null;
  return {
    ...base,
    status: closed ? "closed" : "open",
    statusLabel: closed
      ? `Closed — ${outcome}${resultR !== null ? ` ${fmtR(resultR)}` : ""}`
      : tier === "premium"
        ? "Live — running"
        : `Running — revealed after the ${TIER_RULES.freeDelayMinutes}m delay`,
    locked: false,
    unlocksAt: null,
    entry: signal.entry,
    sl: signal.stopLoss,
    tp: signal.takeProfit,
    rr: signal.rewardToRisk,
    outcome,
    resultR,
    resolvedAt: closed ? signal.resolvedAt : null,
    timeframeBreakdown: tier === "premium" ? signal.breakdown.map((b) => ({ ...b })) : null,
  };
}

/** The oldest trigger time the individual-setup list includes for this tier (null: no limit). */
export function historyCutoff(tier: PlanTier, now: Date = new Date()): Date | null {
  return tier === "premium" ? null : new Date(now.getTime() - TIER_RULES.freeHistoryDays * DAY_MS);
}

/** Free: the last 7 days of setups. Premium: all of them. Statistics are computed elsewhere, from every row. */
export function filterHistoryForTier<T extends Pick<SetupSignal, "triggeredAt">>(signals: readonly T[], tier: PlanTier, now: Date = new Date()): T[] {
  const cutoff = historyCutoff(tier, now);
  if (!cutoff) return [...signals];
  return signals.filter((s) => Date.parse(s.triggeredAt) >= cutoff.getTime());
}

/**
 * The tier for a request, from what the server established:
 *   - `premium`: the verified account has Premium (lib/server/tier.ts, read from the database);
 *   - `devOverride`: the developer preview switch ("free" / "premium"), honoured only outside
 *     production, so it can't be used to unlock anything on the live site.
 * Anything else, signed out included, is Free.
 */
export function resolveTier({ premium, devOverride, nodeEnv }: { premium: boolean; devOverride?: string | null; nodeEnv?: string }): PlanTier {
  if (nodeEnv !== "production" && isPlanTier(devOverride)) return devOverride;
  return premium ? "premium" : "free";
}
