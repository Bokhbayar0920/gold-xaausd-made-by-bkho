/**
 * Who may receive trade alerts (push and Telegram). Server-only.
 *
 *   - Premium users: app_metadata.plan = "premium", granted in /admin;
 *   - the admin account (lib/server/admin-identity.ts, confirmed, ADMIN_USER_ID when set);
 *   - the trading account owner (TRADING_ALLOWED_EMAILS, same rules as trading).
 * Banned accounts never.
 *
 * Always read from the database (auth.users), never from the access token: a
 * token keeps its old plan for up to an hour, and revoking Premium must stop
 * alerts on the next send.
 */
import "server-only";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { planOf } from "./admin";
import { isAdminEmail } from "./admin-identity";
import { isTradingAccount } from "./trading-config";

const ADMIN_USER_ID = process.env.ADMIN_USER_ID?.trim() || null;

export function alertsAllowed(u: User): boolean {
  if (u.banned_until && Date.parse(u.banned_until) > Date.now()) return false;
  if (planOf(u) === "premium") return true;
  const admin = isAdminEmail(u.email) && !!u.email_confirmed_at && !u.is_anonymous && (!ADMIN_USER_ID || u.id === ADMIN_USER_ID);
  return admin || isTradingAccount(u);
}

/** Run `task` over `items`, at most `limit` at a time. */
export async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await task(items[next++]);
    }),
  );
}

/** One user, or null when there's no such user. Throws when the database can't answer. */
async function loadUser(admin: SupabaseClient, id: string): Promise<User | null> {
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error) {
    if (error.status === 404) return null;
    throw new Error(`auth user ${id}: ${error.message}`);
  }
  return data.user;
}

/** Whether this user may receive alerts. False when unknown or the database can't answer. */
export async function userAllowed(admin: SupabaseClient, id: string): Promise<boolean> {
  try {
    const u = await loadUser(admin, id);
    return !!u && alertsAllowed(u);
  } catch (err) {
    console.error("[alerts] access:", err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * Which of these users may receive alerts. Up to 200 are looked up one by one; more than
 * that, the whole user list is read 1,000 at a time (fewer calls). Throws when the
 * database can't answer, so the caller can retry rather than skip people.
 */
export async function allowedUserIds(admin: SupabaseClient, ids: string[]): Promise<Set<string>> {
  const allowed = new Set<string>();
  if (ids.length <= 200) {
    await pool(ids, 20, async (id) => {
      const u = await loadUser(admin, id);
      if (u && alertsAllowed(u)) allowed.add(id);
    });
    return allowed;
  }
  const wanted = new Set(ids);
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`auth users page ${page}: ${error.message}`);
    for (const u of data.users) if (wanted.has(u.id) && alertsAllowed(u)) allowed.add(u.id);
    if (data.users.length < 1000) return allowed;
  }
}
