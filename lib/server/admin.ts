/**
 * Admin authorization: the one place that decides who the admin is. Server-only.
 *
 * Three layers use it, and each one checks on its own:
 *   proxy.ts               optimistic: session cookie's email (no database call)
 *   app/admin/layout.tsx   full check on every /admin render (cookie session)
 *   app/api/admin/*        full check on every request (Bearer token)
 *
 * The full check loads the user with the service key, so it trusts the
 * database, not the token's claims, and requires all of:
 *   - a valid, non-anonymous session;
 *   - the exact admin email (trimmed, case-insensitive);
 *   - a CONFIRMED email: an unconfirmed sign-up with the admin's address
 *     never passes;
 *   - not banned;
 *   - when ADMIN_USER_ID is set, that exact user id (recommended: it pins
 *     the admin to one account even if the email is ever re-registered).
 *
 * What code can't check is who set the account's password. If someone signed
 * up with the admin address before its owner, confirming the email later
 * would confirm their account. So create the admin account cleanly (see
 * DEPLOY.md, "Admin account"): delete any existing user with the address,
 * sign up, confirm, then reset the password and pin ADMIN_USER_ID.
 */
import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { cache } from "react";
import type { AdminUserRow, Plan } from "../admin-api";
import { isAdminEmail } from "./admin-identity";
import { getSupabaseAdmin, verifyRequestUser } from "./supabase-admin";

export { ADMIN_EMAIL, isAdminEmail } from "./admin-identity";

/** Optional extra lock: the admin's Supabase user id (Authentication → Users). */
const ADMIN_USER_ID = process.env.ADMIN_USER_ID?.trim() || null;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

export interface AdminIdentity {
  id: string;
  email: string;
}

/** The authoritative check for a verified user id. Null unless every condition holds. */
export async function confirmAdmin(userId: string): Promise<AdminIdentity | null> {
  if (ADMIN_USER_ID && userId !== ADMIN_USER_ID) return null;
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  try {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    const u = data?.user;
    if (error || !u) return null;
    if (u.is_anonymous || !u.email_confirmed_at || !isAdminEmail(u.email)) return null;
    if (u.banned_until && Date.parse(u.banned_until) > Date.now()) return null;
    return { id: u.id, email: (u.email ?? "").trim().toLowerCase() };
  } catch {
    return null;
  }
}

export type AdminCheck =
  | { ok: true; admin: AdminIdentity }
  | { ok: false; status: 401 | 403 | 503; code: "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_CONFIGURED"; error: string };

/** API routes: the Bearer token's user must be the admin, with a session that's still live. */
export async function requireAdminRequest(request: Request): Promise<AdminCheck> {
  const user = await verifyRequestUser(request);
  if (!user) return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Sign in first." };
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, status: 503, code: "NOT_CONFIGURED", error: "The database isn't configured on the server." };
  }
  // The claim check is only a fast reject; confirmAdmin re-reads the user from the database.
  if (!isAdminEmail(user.email)) return { ok: false, status: 403, code: "FORBIDDEN", error: "This area is for the site admin only." };
  // getClaims() checks only the signature and expiry. getUser() asks Supabase, so a token
  // whose session was signed out or revoked stops working at once, not when it expires.
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
  const live = await supabase.auth.getUser(token).catch(() => null);
  if (!live || live.error || live.data.user?.id !== user.id) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Your session has ended. Sign in again." };
  }
  const admin = await confirmAdmin(user.id);
  if (!admin) return { ok: false, status: 403, code: "FORBIDDEN", error: "This area is for the site admin only." };
  return { ok: true, admin };
}

/**
 * The session's user id and email from the auth cookies, verified with getClaims()
 * (signature and expiry), or null. Shared by the admin layout; proxy.ts does the same
 * with the request's cookies.
 */
async function cookieClaims(): Promise<{ sub: string; email: unknown } | null> {
  if (!url || !publishableKey) return null;
  const store = await cookies();
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      // Server Components can't set cookies; the browser client refreshes the session itself.
      setAll: () => {},
    },
  });
  try {
    const { data, error } = await supabase.auth.getClaims();
    const c = data?.claims;
    if (error || !c?.sub || c.role !== "authenticated" || c.is_anonymous === true) return null;
    return { sub: c.sub, email: c.email };
  } catch {
    return null;
  }
}

/** Server components (the /admin layout): the cookie session's user must be the admin. Once per render. */
export const getAdminFromCookies = cache(async (): Promise<AdminIdentity | null> => {
  const claims = await cookieClaims();
  if (!claims || !isAdminEmail(claims.email)) return null;
  return confirmAdmin(claims.sub);
});

/* ── Plans ──────────────────────────────────────────────────────────────── */

/**
 * The plan lives in the user's app_metadata: only the service key can write it
 * (users can edit user_metadata, never app_metadata), and it's included in the
 * user's access token, so other server code can gate premium features on it.
 */
export const planOf = (u: Pick<User, "app_metadata">): Plan => (u.app_metadata?.plan === "premium" ? "premium" : "free");

export function toAdminRow(u: User): AdminUserRow {
  const meta = (u.app_metadata ?? {}) as Record<string, unknown>;
  return {
    id: u.id,
    email: u.email ?? null,
    createdAt: u.created_at,
    lastSignInAt: u.last_sign_in_at ?? null,
    confirmed: Boolean(u.email_confirmed_at),
    plan: planOf(u),
    planUpdatedAt: typeof meta.plan_updated_at === "string" ? meta.plan_updated_at : null,
    planUpdatedBy: typeof meta.plan_updated_by === "string" ? meta.plan_updated_by : null,
    isAdmin: isAdminEmail(u.email) && (!ADMIN_USER_ID || u.id === ADMIN_USER_ID),
  };
}
