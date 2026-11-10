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
