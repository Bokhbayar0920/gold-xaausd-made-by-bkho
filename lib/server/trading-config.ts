/**
 * Who may trade, what, and how much. Server-only.
 *
 * The bridge trades the one MT5 account logged in on this machine, so a
 * signed-in user is not enough: only emails in TRADING_ALLOWED_EMAILS may
 * send orders. An empty list means nobody can.
 */
import "server-only";
import type { User } from "@supabase/supabase-js";
import { DAILY_LOSS_LIMITS, strictestDailyLossLimit } from "../mt5-api";
import { getSupabaseAdmin, type VerifiedUser } from "./supabase-admin";

/** The broker's gold symbol. Must also be in the bridge's ALLOWED_SYMBOLS. */
export const TRADING_SYMBOL = (process.env.MT5_SYMBOL ?? "XAUUSD").trim() || "XAUUSD";

/** Hard cap per order, in lots (max 10). The bridge enforces its own cap too. */
export const SERVER_MAX_LOTS = Math.min(10, Math.max(0.01, Number(process.env.MAX_ORDER_LOTS ?? "1") || 1));

/**
 * Optional hard limit on today's account loss, in % of the day's starting balance
 * (MAX_DAILY_LOSS_PERCENT). Once reached, /api/trade refuses new orders until
 * 00:00 UTC. The user's own "Max daily drawdown" setting applies on top; the
 * lower of the two wins.
 */
const envDailyLoss = Number(process.env.MAX_DAILY_LOSS_PERCENT ?? "");
export const SERVER_DAILY_LOSS_LIMIT =
  Number.isFinite(envDailyLoss) && envDailyLoss >= DAILY_LOSS_LIMITS.min && envDailyLoss <= DAILY_LOSS_LIMITS.max ? envDailyLoss : null;

/**
 * The limit from the X-Max-Daily-Loss header: null when absent, "invalid" when
 * present but not a number in range (refused rather than ignored, so a bad
 * value can't silently switch the protection off).
 */
export function parseDailyLossHeader(value: string | null): number | null | "invalid" {
  if (value === null || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= DAILY_LOSS_LIMITS.min && n <= DAILY_LOSS_LIMITS.max ? n : "invalid";
}

/** The limit in force: the lower of the user's and the server's, or null. */
export const effectiveDailyLossLimit = (user: number | null): number | null => strictestDailyLossLimit(user, SERVER_DAILY_LOSS_LIMIT);

// TRADING_ALLOWED_EMAILS is the documented name. The NEXT_PUBLIC_ spelling is accepted
// too; this file is server-only, so neither value ever reaches the browser bundle.
const ALLOWED_EMAILS = new Set(
  (process.env.TRADING_ALLOWED_EMAILS || process.env.NEXT_PUBLIC_TRADING_ALLOWED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
);

// Optional extra lock: the allowed accounts' user ids (Supabase → Authentication → Users).
const ALLOWED_USER_IDS = new Set(
  (process.env.TRADING_ALLOWED_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

export const isTradingListConfigured = ALLOWED_EMAILS.size > 0;

/**
 * Only listed emails, re-read from the database rather than taken from the token:
 * the address must be confirmed (so nobody can register an allowed address before
 * its owner and trade with it), the account neither anonymous nor banned, and,
 * when TRADING_ALLOWED_USER_IDS is set, the user id listed too.
 */
export async function canTrade(user: VerifiedUser | null): Promise<boolean> {
  if (!user?.email || !ALLOWED_EMAILS.has(user.email.trim().toLowerCase())) return false;
  if (ALLOWED_USER_IDS.size > 0 && !ALLOWED_USER_IDS.has(user.id)) return false;
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  try {
    const { data, error } = await admin.auth.admin.getUserById(user.id);
    return !error && !!data?.user && isTradingAccount(data.user);
  } catch {
    return false;
  }
}

/** The same rules, for a user already loaded from the database. */
export function isTradingAccount(u: User): boolean {
  if (u.is_anonymous || !u.email_confirmed_at) return false;
  if (u.banned_until && Date.parse(u.banned_until) > Date.now()) return false;
  if (ALLOWED_USER_IDS.size > 0 && !ALLOWED_USER_IDS.has(u.id)) return false;
  return ALLOWED_EMAILS.has((u.email ?? "").trim().toLowerCase());
}

/** 0.01 to the server cap, in whole hundredths. */
export const isValidLots = (n: unknown): n is number =>
  typeof n === "number" &&
  Number.isFinite(n) &&
  n >= 0.01 &&
  n <= SERVER_MAX_LOTS &&
  Math.abs(n * 100 - Math.round(n * 100)) < 1e-9;
