/**
 * Which tier a request gets. Server-only: every API route that shapes data by tier asks here.
 *
 * Premium is read from the database (auth.users), never from the access token's claims: a token
 * keeps its old plan for up to an hour, so a revoked plan must not keep working until it expires.
 * A user is Premium when hasPremium() holds:
 *   - app_metadata.plan = "premium" (granted in /admin today; a payment webhook sets the same field
 *     later, see subscriptionPremium below);
 *   - the admin account (confirmed, ADMIN_USER_ID when set), or the site owner (lib/server/owner.ts).
 * Banned accounts never. Signed out, unknown or a database error: Free (fail closed).
 *
 * Development preview: outside production, the cookie `gd_preview_tier` (or the header
 * `X-GD-Preview-Tier`) set to "free" or "premium" overrides the tier, so both views can be checked
 * without changing an account. In production it is ignored (lib/tier/access.ts resolveTier).
 */
import "server-only";
import type { User } from "@supabase/supabase-js";
import { isPlanTier, resolveTier, type PlanTier } from "../tier/access";
import { planOf } from "./admin";
import { isAdminEmail } from "./admin-identity";
import { isOwnerAccount } from "./owner";
import { getSupabaseAdmin, verifyRequestUser, type VerifiedUser } from "./supabase-admin";

const ADMIN_USER_ID = process.env.ADMIN_USER_ID?.trim() || null;

export const PREVIEW_TIER_COOKIE = "gd_preview_tier";

/**
 * Payment integration hook: when a billing provider is connected, its webhook should set
 * app_metadata.plan (and, if it keeps one, a subscription expiry) on the account. This is where an
 * expiry or a subscriptions table would be checked. Today: the stored plan.
 */
function subscriptionPremium(u: User): boolean {
  return planOf(u) === "premium";
}

/** The Premium rule, for a user loaded from the database. Also decides who gets alerts. */
export function hasPremium(u: User): boolean {
  if (u.banned_until && Date.parse(u.banned_until) > Date.now()) return false;
  if (subscriptionPremium(u)) return true;
  const admin = isAdminEmail(u.email) && !!u.email_confirmed_at && !u.is_anonymous && (!ADMIN_USER_ID || u.id === ADMIN_USER_ID);
  return admin || isOwnerAccount(u);
}

/** A short per-instance cache: the dashboard asks on every refresh, the plan rarely changes. */
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; premium: boolean }>();

/** Whether this verified user has Premium right now. False when the database can't answer. */
export async function userHasPremium(userId: string): Promise<boolean> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.premium;
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  try {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    const premium = !error && !!data?.user && hasPremium(data.user);
    // A failed lookup answers Free (fail closed) but isn't cached, so the next request asks again.
    if (!error || error.status === 404) {
      if (cache.size > 5000) cache.clear();
      cache.set(userId, { at: Date.now(), premium });
    }
    return premium;
  } catch (err) {
    console.error("[tier] plan lookup failed:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** The developer preview switch from the request (honoured only outside production, in resolveTier). */
function previewOverride(request: Request): string | null {
  const header = request.headers.get("x-gd-preview-tier");
  if (header) return header.trim().toLowerCase();
  const cookie = request.headers.get("cookie") ?? "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${PREVIEW_TIER_COOKIE}=([a-z]+)`));
  return m ? m[1] : null;
}

export interface RequestTier {
  tier: PlanTier;
  user: VerifiedUser | null;
  /** True when the development preview switch decided the tier. */
  preview: boolean;
}

export async function resolveRequestTier(request: Request): Promise<RequestTier> {
  const nodeEnv = process.env.NODE_ENV;
  const raw = nodeEnv !== "production" ? previewOverride(request) : null;
  const override = isPlanTier(raw) ? raw : null;
  const user = await verifyRequestUser(request);
  const premium = user && !override ? await userHasPremium(user.id) : false;
  const tier = resolveTier({ premium, devOverride: override, nodeEnv });
  return { tier, user, preview: override !== null && tier === override };
}
