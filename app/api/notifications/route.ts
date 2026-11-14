/**
 * The signed-in user's alert settings.
 *
 *   GET   /api/notifications                       -> NotificationSettings
 *   PATCH /api/notifications  { enabled?, lang? }   -> NotificationSettings
 *
 * Authorization: Bearer <access token>. Stored in public.notification_preferences.
 * Switching alerts on needs Premium (lib/server/alert-access.ts): 403 PREMIUM_REQUIRED
 * otherwise. Switching off and the language are always allowed.
 */
import type { NotificationSettingsPatch } from "@/lib/notifications-api";
import { userAllowed } from "@/lib/server/alert-access";
import { fail, noStore, premiumRequired, readSettings, signedIn } from "@/lib/server/notify-route";
import { readJson } from "@/lib/server/http";

export async function GET(request: Request) {
  const gate = await signedIn(request);
  if ("response" in gate) return gate.response;
  return Response.json(await readSettings(gate.admin, gate.user), { headers: noStore });
}

export async function PATCH(request: Request) {
  const gate = await signedIn(request);
  if ("response" in gate) return gate.response;
  const body = (await readJson(request)) as NotificationSettingsPatch | null;
  const patch: Record<string, unknown> = {};
  if (typeof body?.enabled === "boolean") patch.enabled = body.enabled;
  if (body?.lang === "en" || body?.lang === "mn") patch.lang = body.lang;
  if (Object.keys(patch).length === 0) return fail("BAD_REQUEST", "Nothing to change.", 400);
  if (patch.enabled === true && !(await userAllowed(gate.admin, gate.user.id))) return premiumRequired();
  const { error } = await gate.admin
    .from("notification_preferences")
    .upsert({ user_id: gate.user.id, ...patch, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) {
    console.error("[notifications]", error.message);
    return fail("FAILED", "Couldn't save the setting.", 502);
  }
  return Response.json(await readSettings(gate.admin, gate.user), { headers: noStore });
}
