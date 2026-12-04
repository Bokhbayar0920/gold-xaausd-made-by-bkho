/**
 * Shared risk constants and the news-window rule. Pure functions.
 */

/** One standard XAU/USD lot is 100 troy ounces. */
export const OZ_PER_LOT = 100;

/** Hours a scheduled release keeps counting toward risk. */
export const EVENT_HORIZON_HOURS = 48;

/**
 * Event risk at `now`: the event's weight if it lands inside the horizon (or was released
 * under 30 minutes ago), else 0.
 */
export function eventRiskAt(event: { time: string; riskWeight: number } | null, now: number): number {
  if (!event) return 0;
  const dt = Date.parse(event.time) - now;
  return dt >= -30 * 60_000 && dt <= EVENT_HORIZON_HOURS * 3_600_000 ? event.riskWeight : 0;
}

/** Where the price stands against a plan (labels in the dictionary). */
export type PlanStatus = "watching" | "waiting" | "in-zone" | "past-zone" | "invalidated" | "target-hit";
