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
  /** The user's own take profit, when given on the profit side of the entry. */
  target: CalcTarget | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Null when an input is missing, not positive, or the stop is under a cent from the entry.
 * `target` (optional): the take profit to price as well; ignored when it isn't beyond the entry.
 */
export function calculatePosition(riskAmount: number, entry: number, stop: number, target?: number | null): CalcResult | null {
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
    target: target != null && Number.isFinite(target) && dir * (target - entry) >= 0.01
      ? { rr: (dir * (target - entry)) / stopDistance, price: target, profit: r2(dir * (target - entry) * OZ_PER_LOT * lots) }
      : null,
  };
}

/** Late entry: at or above this remaining R:R the entry is still good. */
export const LATE_OPTIMAL_RR = 1.5;
/** Below this the risk outweighs the reward: too late. */
export const LATE_MIN_RR = 1;

export type LateStatus = "optimal" | "reduced" | "too-late";

export interface LateEntry {
  /** From the plan itself: target above the stop is a buy. */
  side: "long" | "short";
  /** Reward left ÷ risk left, |TP − price| / |SL − price|; null once the price is past a level. */
  rr: number | null;
  status: LateStatus;
  /** The price already went through the stop or the target. */
  past: "stop" | "target" | null;
}

/**
 * The furthest entries a plan allows: where the R:R left drops to 1:1 (the cutoff, halfway
 * between SL and TP) and to 1:1.5 (the end of "Optimal"). Solving (TP − p) / (p − SL) = k
 * gives p = (TP + k·SL) / (1 + k) for buys and sells alike. Rounded to the cent toward the
 * stop, so an entry at the shown price still gets at least that R:R. Null when a level is
 * missing or stop = target.
 */
export function entryCutoffs(stop: number, target: number): { side: "long" | "short"; cutoff: number; optimal: number } | null {
  if (![stop, target].every((n) => Number.isFinite(n) && n > 0) || Math.abs(target - stop) < 0.01) return null;
  const side = target > stop ? "long" : "short";
  const at = (k: number) => {
    const cents = ((target + k * stop) / (1 + k)) * 100;
    // Toward the stop; the epsilon keeps float noise (408499.9999…) from costing a whole cent.
    return (side === "long" ? Math.floor(cents + 1e-9) : Math.ceil(cents - 1e-9)) / 100;
  };
  return { side, cutoff: at(LATE_MIN_RR), optimal: at(LATE_OPTIMAL_RR) };
}

/**
 * Re-checks a planned trade at the current price (a late entry). The direction comes from the
 * plan's stop and target, never from the price, so a price through the stop reads as "past the
 * stop" rather than as a trade the other way. Null when a level is missing or stop = target.
 */
export function evaluateLateEntry(price: number, stop: number, target: number): LateEntry | null {
  if (![price, stop, target].every((n) => Number.isFinite(n) && n > 0) || Math.abs(target - stop) < 0.01) return null;
  const side = target > stop ? "long" : "short";
  const dir = side === "long" ? 1 : -1;
  const risk = dir * (price - stop);
  const reward = dir * (target - price);
  if (risk <= 0) return { side, rr: null, status: "too-late", past: "stop" };
  if (reward <= 0) return { side, rr: null, status: "too-late", past: "target" };
  const rr = reward / risk;
  // The epsilon keeps float noise (16.2 / 16.200000001) from dropping an exact 1:1 or 1:1.5 a level.
  const atLeast = (min: number) => rr + 1e-9 >= min;
  return { side, rr, status: atLeast(LATE_OPTIMAL_RR) ? "optimal" : atLeast(LATE_MIN_RR) ? "reduced" : "too-late", past: null };
}
