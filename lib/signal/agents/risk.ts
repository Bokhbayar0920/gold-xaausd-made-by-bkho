/**
 * Position sizing (when the user gives a balance and a risk %), from a setup's stop distance:
 *   risk amount ($)       = balance x risk % / 100
 *   risk per 1 lot ($)    = stop distance ($/oz) x 100 oz
 *   recommended lots      = risk amount / risk per lot, rounded DOWN to 0.01
 * Rounding down never risks more than the chosen %. Under 0.01 lot, the
 * broker minimum, it returns 0.01 flagged `highRisk`.
 */
import type { PositionSizing, SizingInput } from "../../types";

import { OZ_PER_LOT } from "../../risk";

/** XAU/USD contract: one standard lot is OZ_PER_LOT (100) troy ounces, traded in 0.01-lot steps. */
export const MIN_LOT = 0.01;
/** Upper bound on a recommendation. Retail brokers cap single XAU/USD orders well below this. */
export const MAX_LOTS = 100;
/** Accepted inputs. Outside them, no size is given rather than a nonsense one. */
export const SIZING_LIMITS = { minBalance: 1, maxBalance: 1_000_000_000, minRiskPercent: 0.01, maxRiskPercent: 10 } as const;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Validates raw inputs (strings from headers, or numbers). Null when either is missing or out of range. */
export function parseSizing(balance: unknown, riskPercent: unknown): SizingInput | null {
  const missing = (x: unknown) => x === null || x === undefined || x === "";
  if (missing(balance) || missing(riskPercent)) return null;
  const b = Number(balance);
  const p = Number(riskPercent);
  const L = SIZING_LIMITS;
  if (!Number.isFinite(b) || b < L.minBalance || b > L.maxBalance) return null;
  if (!Number.isFinite(p) || p < L.minRiskPercent || p > L.maxRiskPercent) return null;
  return { balance: b, riskPercent: p };
}

/**
 * Lots that risk at most `riskAmount` dollars when each lot loses `riskPerLot`: rounded down
 * to the 0.01 step, held between MIN_LOT (highRisk: even that risks more) and MAX_LOTS (capped).
 */
export function lotsForRisk(riskAmount: number, riskPerLot: number): { lots: number; highRisk: boolean; capped: boolean } {
  // The epsilon keeps float noise (0.3 -> 0.2999...) from losing a step.
  const floored = Math.floor((riskAmount / riskPerLot) * 100 + 1e-9) / 100;
  const highRisk = floored < MIN_LOT;
  const capped = floored > MAX_LOTS;
  return { lots: r2(highRisk ? MIN_LOT : capped ? MAX_LOTS : floored), highRisk, capped };
}

/** The recommended size for a stop `stopDistance` dollars per ounce from the entry. */
export function sizePosition(stopDistance: number, input: SizingInput): PositionSizing | undefined {
  if (!(stopDistance > 0) || !Number.isFinite(stopDistance)) return undefined;
  const riskAmount = (input.balance * input.riskPercent) / 100;
  const riskPerLot = stopDistance * OZ_PER_LOT;
  const { lots, highRisk, capped } = lotsForRisk(riskAmount, riskPerLot);
  const actualRisk = r2(lots * riskPerLot);
  return {
    balance: input.balance,
    riskPercent: input.riskPercent,
    riskAmount: r2(riskAmount),
    stopDistance: r2(stopDistance),
    riskPerLot: r2(riskPerLot),
    lots,
    actualRisk,
    actualRiskPercent: Math.round((actualRisk / input.balance) * 100 * 1000) / 1000,
    highRisk,
    capped,
  };
}
