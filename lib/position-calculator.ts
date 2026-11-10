/**
 * The position size and risk calculator's math (components/dashboard/PositionCalculator.tsx).
 * Pure, so it's tested directly.
 *
 * XAU/USD: 1.00 lot is 100 oz, so a $1.00 move is $100 per lot.
 *   lots = risk $ / (|entry − stop| × 100), rounded down to the 0.01 step
 * (lotsForRisk, the same rule as the risk agent's recommended size).
 * The side follows the stop: below the entry is a buy, above it a sell.
 */
import { OZ_PER_LOT } from "./risk";
import { lotsForRisk } from "./signal/agents/risk";

/** One pip on XAU/USD: $0.10 (10 points of a 2-decimal quote, as MT4/MT5 count them). */
export const PIP = 0.1;
/** The take-profit levels shown, as reward : risk multiples. */
export const CALC_RR = [2, 3] as const;

export interface CalcTarget {
  /** Reward : risk, e.g. 2 for 1:2. */
  rr: number;
  price: number;
  /** Dollars made at that price with `lots`. */
  profit: number;
}

export interface CalcResult {
  side: "long" | "short";
  /** |entry − stop| in dollars per ounce. */
  stopDistance: number;
  stopPips: number;
  /** Dollars lost per 1.00 lot at the stop. */
  riskPerLot: number;
  /** Risk ÷ risk per lot, before rounding. */
  exactLots: number;
  /** What to trade: rounded down to 0.01, at least 0.01, at most 100. */
  lots: number;
  /** Dollars lost at the stop with `lots`. */
  actualRisk: number;
  /** Even 0.01 lot risks more than the budget (lots is 0.01, actualRisk above the budget). */
  belowMinimum: boolean;
  /** Held at the 100-lot cap. */
  capped: boolean;
  targets: CalcTarget[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Null when an input is missing, not positive, or the stop is under a cent from the entry. */
export function calculatePosition(riskAmount: number, entry: number, stop: number): CalcResult | null {
  if (![riskAmount, entry, stop].every((n) => Number.isFinite(n) && n > 0)) return null;
  const stopDistance = r2(Math.abs(entry - stop));
  if (stopDistance < 0.01) return null;

  const side = stop < entry ? "long" : "short";
  const dir = side === "long" ? 1 : -1;
  const riskPerLot = stopDistance * OZ_PER_LOT;
  const { lots, highRisk, capped } = lotsForRisk(riskAmount, riskPerLot);
  const actualRisk = r2(lots * riskPerLot);

  return {
    side,
    stopDistance,
    stopPips: Math.round(stopDistance / PIP),
    riskPerLot: r2(riskPerLot),
    exactLots: riskAmount / riskPerLot,
    lots,
    actualRisk,
    belowMinimum: highRisk,
    capped,
    targets: CALC_RR.map((rr) => ({ rr, price: r2(entry + dir * rr * stopDistance), profit: r2(rr * actualRisk) })),
  };
}
