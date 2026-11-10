/** Shared pieces of the /api/notifications/* routes. Server-only. */
import "server-only";
import type { NotificationSettings } from "../notifications-api";
import { userAllowed } from "./alert-access";
import { isOwner } from "./owner";
import { fcmConfigured } from "./fcm";
import { getSupabaseAdmin, verifyRequestUser, type VerifiedUser } from "./supabase-admin";
import { telegramConfigured } from "./telegram";

export const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };
export const fail = (code: string, error: string, status: number) => Response.json({ error, code }, { status, headers: noStore });
export const premiumRequired = () => fail("PREMIUM_REQUIRED", "Trade alerts are a Premium feature.", 403);

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

/** A signed-in user and the database, or the response to send instead. */
export async function signedIn(request: Request): Promise<{ user: VerifiedUser; admin: Admin } | { response: Response }> {
  const user = await verifyRequestUser(request);
  if (!user) return { response: fail("SIGN_IN", "Sign in first.", 401) };
  const admin = getSupabaseAdmin();
  if (!admin) return { response: fail("NOT_CONFIGURED", "The database isn't set up.", 503) };
  return { user, admin };
}

/**
 * The user's settings as the dashboard sees them (defaults when there's no row yet).
 * A stored "on" from before a plan was revoked reads as off, and comes back with Premium.
 */
export async function readSettings(admin: Admin, user: VerifiedUser): Promise<NotificationSettings> {
  const userId = user.id;
  const [premium, owner, { data: prefs }, { count }] = await Promise.all([
    userAllowed(admin, userId),
    isOwner(user),
    admin.from("notification_preferences").select("enabled, lang, telegram_chat_id, telegram_username").eq("user_id", userId).maybeSingle(),
    admin.from("fcm_tokens").select("token", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  const p = prefs as { enabled: boolean; lang: string; telegram_chat_id: number | null; telegram_username: string | null } | null;
  return {
    premium,
    owner,
    enabled: premium && (p?.enabled ?? false),
    lang: p?.lang === "mn" ? "mn" : "en",
    telegram: { available: telegramConfigured, linked: p?.telegram_chat_id != null, username: p?.telegram_username ?? null },
    push: { available: fcmConfigured, devices: count ?? 0 },
  };
}
