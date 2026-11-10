/**
 * Risk agent: stop and targets, strictly from the entry zone.
 *
 * For a long (a short mirrors it), with the mode's numbers (lib/signal/modes.ts):
 *   entry     the zone's midpoint (where a limit order sits)
 *   stop      `stopBuffer` units below the zone's low: beyond the structure
 *             the zone is built on, outside the mode's ordinary noise
 *             (scalp 0.25 × 15-min ATR, day 0.2 × daily ATR, swing 0.5 × daily ATR)
 *   target 1  the first opposing level at least `minRR` from the entry,
 *             else exactly `minRR` (scalp 1.5R, day 2R, swing 2.5R)
 *   target 2  the next one at least `minRR2` away, else exactly that
 *             (scalp 2.5R, day 3R, swing 4R)
 *
 * Targets round away from the entry, so the floors always hold. The agent
 * also prices the same trade entered at the current price, to show what
 * chasing costs.
 *
 * Position size (when the user gives a balance and a risk %), from the stop
 * distance measured at the zone's midpoint:
 *   risk amount ($)       = balance x risk % / 100
 *   risk per 1 lot ($)    = stop distance ($/oz) x 100 oz
 *   recommended lots      = risk amount / risk per lot, rounded DOWN to 0.01
 * Rounding down never risks more than the chosen %. Under 0.01 lot, the
 * broker minimum, it returns 0.01 flagged `highRisk`.
 */
import type { ModeProfile } from "../modes";
import type { Direction, PositionSizing, RiskAnalysis, SizingInput } from "../../types";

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

export interface Level {
  price: number;
  label: string;
}

export interface RiskInput {
  direction: Direction;
  price: number;
  zone: { low: number; high: number };
  /** The mode's volatility unit in dollars. */
  unit: number;
  profile: ModeProfile["risk"];
  /** Every structural level of the mode, both sides of price. Targets and the no-stop level come from these. */
  levels: Level[];
  /** The user's balance and risk %, for a lot size. */
  sizing?: SizingInput | null;
}

export interface RiskPlan {
  entry: number;
  stop: number;
  risk: number;
  tp1: Level;
  tp2: Level;
  /** Where price could run with no stop: the next level beyond it. */
  noStop: Level;
  analysis: RiskAnalysis;
}

/** Drop levels within `gap` of one already kept (input sorted nearest first). */
function dedupe(levels: Level[], gap: number): Level[] {
  const out: Level[] = [];
  for (const l of levels) if (!out.some((o) => Math.abs(o.price - l.price) < gap)) out.push(l);
  return out;
}

export function planRisk(input: RiskInput): RiskPlan {
  const { direction, price, zone, unit, profile } = input;
  const long = direction === "long";
  const d = long ? 1 : -1;

  const entry = (zone.low + zone.high) / 2;
  const stop = long
    ? Math.floor((zone.low - profile.stopBuffer * unit) * 2) / 2
    : Math.ceil((zone.high + profile.stopBuffer * unit) * 2) / 2;
  const risk = Math.abs(entry - stop);

  // Opposing levels beyond price, nearest first.
  const minGap = profile.minTargetGap * unit;
  const beyond = dedupe(
    input.levels.filter((l) => Number.isFinite(l.price) && (l.price - price) * d >= minGap).sort((a, b) => (a.price - b.price) * d),
    minGap,
  );
  const rFrom = (p: number) => ((p - entry) * d) / risk;
  // Round targets away from the entry, so rounding can never pull one under its R:R floor.
  const away = (p: number) => (long ? Math.ceil(p * 2) / 2 : Math.floor(p * 2) / 2);

  const tp1Structure = beyond.find((l) => rFrom(l.price) >= profile.minRR);
  // Fallback: exactly the floor, but never short of price (a target the market is already past isn't one).
  const tp1Fallback = entry + d * Math.max(profile.minRR * risk, Math.abs(price - entry) + minGap);
  const tp1: Level = tp1Structure
    ? { price: away(tp1Structure.price), label: tp1Structure.label }
    : { price: away(tp1Fallback), label: `${profile.minRR}× the risk (no level closer)` };

  const tp2Structure = beyond.find((l) => (l.price - tp1.price) * d >= minGap && rFrom(l.price) >= profile.minRR2);
  const tp2Fallback = long
    ? Math.max(entry + profile.minRR2 * risk, tp1.price + 2 * minGap)
    : Math.min(entry - profile.minRR2 * risk, tp1.price - 2 * minGap);
  const tp2: Level = tp2Structure
    ? { price: away(tp2Structure.price), label: tp2Structure.label }
    : { price: away(tp2Fallback), label: `${profile.minRR2}× the risk (no level closer)` };

  // Beyond the stop: the nearest level past it, else four stop-buffers further.
  const pastStop = input.levels
    .filter((l) => Number.isFinite(l.price) && (stop - l.price) * d > 0)
    .sort((a, b) => (b.price - a.price) * d);
  const noStop: Level = pastStop[0]
    ? { price: Math.round(pastStop[0].price), label: pastStop[0].label }
    : { price: Math.round(stop - d * 4 * profile.stopBuffer * unit), label: "the next leg past the stop" };

  // The same trade entered at the current price: only meaningful while price is still above the stop.
  const riskNow = (price - stop) * d;
  const rewardNow = (tp1.price - price) * d;
  const rrNow = riskNow > 0 && rewardNow > 0 ? rewardNow / riskNow : null;
  const sizing = input.sizing ? sizePosition(risk, input.sizing) : undefined;

  return {
    entry,
    stop,
    risk,
    tp1,
    tp2,
    noStop,
    analysis: {
      rrZone: [r2(rFrom(tp1.price)), r2(rFrom(tp2.price))],
      rrNow: rrNow === null ? null : r2(rrNow),
      minRR: profile.minRR,
      riskPerOz: r2(risk),
      ...(sizing ? { sizing } : {}),
    },
  };
}
