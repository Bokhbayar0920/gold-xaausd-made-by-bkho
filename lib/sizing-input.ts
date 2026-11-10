/**
 * Pure helpers for the sizing inputs (balance, risk %, prices) of the sizing strip and
 * the position calculator. Kept out of the React components so they can be tested directly.
 */
import { SIZING_LIMITS } from "./signal/agents/risk";

export const validBalance = (n: number) => Number.isFinite(n) && n >= SIZING_LIMITS.minBalance && n <= SIZING_LIMITS.maxBalance;
export const validRisk = (n: number) => Number.isFinite(n) && n >= SIZING_LIMITS.minRiskPercent && n <= SIZING_LIMITS.maxRiskPercent;

/**
 * "10,000" / "10,000.50" (commas only as groups of three) or "2500.5" / "2500,5"
 * (a single comma followed by up to `decimals` digits is a decimal comma, as on many
 * phone keyboards). Empty -> null; anything else -> NaN, so "2500,5" can't become 25005.
 */
function parseAmount(text: string, decimals: number): number | null {
  const clean = text.replace(/[\s$]/g, "");
  if (clean === "") return null;
  if (new RegExp(`^\\d{1,3}(,\\d{3})+(\\.\\d{1,${decimals}})?$`).test(clean)) return Number(clean.replace(/,/g, ""));
  if (new RegExp(`^\\d+([.,]\\d{1,${decimals}})?$`).test(clean)) return Number(clean.replace(",", "."));
  return NaN;
}

/** A dollar amount: up to 2 decimals. */
export const parseBalance = (text: string) => parseAmount(text, 2);

/** A gold price: up to 3 decimals ("4,084.25", "4084,255"). */
export const parsePrice = (text: string) => parseAmount(text, 3);

/** "1", "0.5", "0,5" -> number; empty or malformed -> NaN. */
export function parseRisk(text: string): number {
  const clean = text.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : NaN;
}
