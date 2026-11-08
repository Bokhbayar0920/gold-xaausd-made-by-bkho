/**
 * Pure helpers for the position-sizing inputs and the trade dialog's budget
 * check. Kept out of the React components so they can be tested directly.
 */
import { SIZING_LIMITS } from "./signal/agents/risk";

export const validBalance = (n: number) => Number.isFinite(n) && n >= SIZING_LIMITS.minBalance && n <= SIZING_LIMITS.maxBalance;
export const validRisk = (n: number) => Number.isFinite(n) && n >= SIZING_LIMITS.minRiskPercent && n <= SIZING_LIMITS.maxRiskPercent;

/**
 * "10,000" / "10,000.50" (commas only as groups of three) or "2500.5" / "2500,5"
 * (a single comma followed by 1–2 digits is a decimal comma, as on many phone
 * keyboards). Empty -> null; anything else -> NaN, so "2500,5" can't become 25005.
 */
export function parseBalance(text: string): number | null {
  const clean = text.replace(/[\s$]/g, "");
  if (clean === "") return null;
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(clean)) return Number(clean.replace(/,/g, ""));
  if (/^\d+([.,]\d{1,2})?$/.test(clean)) return Number(clean.replace(",", "."));
  return NaN;
}

/** "1", "0.5", "0,5" -> number; empty or malformed -> NaN. */
export function parseRisk(text: string): number {
  const clean = text.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : NaN;
}

/**
 * Does the broker-priced order lose more than the budget at the stop? If so, the
 * largest size (0.01 steps, at most `maxLots`) that fits. `riskAmount` is the
 * broker preview's loss for `volume` lots, so it already reflects the real fill
 * price and the broker's contract size.
 */
export function fitToBudget(riskAmount: number, volume: number, budget: number, maxLots: number) {
  // Half a percent of slack absorbs cent rounding in the broker's figures.
  const over = volume > 0 && riskAmount > budget * 1.005;
  const perLot = volume > 0 ? riskAmount / volume : 0;
  const fit = perLot > 0 ? Math.min(maxLots, Math.floor((budget / perLot) * 100 + 1e-9) / 100) : 0;
  return { over, perLot, fit };
}
