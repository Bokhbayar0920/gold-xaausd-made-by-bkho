/**
 * Who the site's owner is. Server-only.
 *
 * The owner is the account listed in TRADING_ALLOWED_EMAILS (the variable keeps its old name,
 * from when the site could place MT5 orders, so existing deployments need no change). The
 * owner gets trade alerts without a Premium plan (lib/server/alert-access.ts), and the owner's
 * open dashboard broadcasts each new setup at once (/api/notifications/dispatch) instead of
 * waiting for the background job.
 *
 * Checked against the database, not the access token: the address must be confirmed (so
 * nobody can register the owner's address first), the account neither anonymous nor banned,
 * and, when TRADING_ALLOWED_USER_IDS is set, the user id listed too.
 */
import "server-only";
import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin, type VerifiedUser } from "./supabase-admin";

// The NEXT_PUBLIC_ spelling is accepted too; this file is server-only, so neither reaches the browser.
const OWNER_EMAILS = new Set(
  (process.env.TRADING_ALLOWED_EMAILS || process.env.NEXT_PUBLIC_TRADING_ALLOWED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
);

// Optional extra lock: the owner accounts' user ids (Supabase → Authentication → Users).
const OWNER_USER_IDS = new Set(
  (process.env.TRADING_ALLOWED_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

/** The owner rules, for a user already loaded from the database. */
export function isOwnerAccount(u: User): boolean {
  if (u.is_anonymous || !u.email_confirmed_at) return false;
  if (u.banned_until && Date.parse(u.banned_until) > Date.now()) return false;
  if (OWNER_USER_IDS.size > 0 && !OWNER_USER_IDS.has(u.id)) return false;
  return OWNER_EMAILS.has((u.email ?? "").trim().toLowerCase());
}

/** Whether this verified user is the owner (re-read from the database). */
export async function isOwner(user: VerifiedUser | null): Promise<boolean> {
  if (!user?.email || !OWNER_EMAILS.has(user.email.trim().toLowerCase())) return false;
  if (OWNER_USER_IDS.size > 0 && !OWNER_USER_IDS.has(user.id)) return false;
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  try {
    const { data, error } = await admin.auth.admin.getUserById(user.id);
    return !error && !!data?.user && isOwnerAccount(data.user);
  } catch {
    return false;
  }
}
