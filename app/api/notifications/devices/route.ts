/**
 * This device's Firebase Cloud Messaging token.
 *
 *   POST   /api/notifications/devices  { token }   Bearer token required: saves it for this user
 *   DELETE /api/notifications/devices  { token }   removes it
 *
 * DELETE needs no sign-in: an FCM token is a long secret only that device
 * knows, so knowing it is proof enough, and a device that signed out can
 * still stop its alerts. A token registered by another account moves to the
 * one signed in now (same browser, different user). Registering needs Premium
 * (403 PREMIUM_REQUIRED); removing never does.
 */
import { userAllowed } from "@/lib/server/alert-access";
import { fail, noStore, premiumRequired, readSettings, signedIn } from "@/lib/server/notify-route";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";
import { readJson } from "@/lib/server/http";

const tokenOk = (v: unknown): v is string => typeof v === "string" && v.length >= 20 && v.length <= 4096 && /^[A-Za-z0-9_:\-.]+$/.test(v);

export async function POST(request: Request) {
  const gate = await signedIn(request);
  if ("response" in gate) return gate.response;
  const body = (await readJson(request)) as { token?: unknown } | null;
  if (!tokenOk(body?.token)) return fail("BAD_REQUEST", "That isn't an FCM token.", 400);
  if (!(await userAllowed(gate.admin, gate.user.id))) return premiumRequired();
  const now = new Date().toISOString();
  const { error } = await gate.admin.from("fcm_tokens").upsert(
    { token: body.token, user_id: gate.user.id, user_agent: request.headers.get("user-agent")?.slice(0, 300) ?? null, last_seen_at: now },
    { onConflict: "token" },
  );
  if (error) {
    console.error("[notifications/devices]", error.message);
    return fail("FAILED", "Couldn't save this device.", 502);
  }
  return Response.json(await readSettings(gate.admin, gate.user), { headers: noStore });
}

export async function DELETE(request: Request) {
  const admin = getSupabaseAdmin();
  if (!admin) return fail("NOT_CONFIGURED", "The database isn't set up.", 503);
  const body = (await readJson(request)) as { token?: unknown } | null;
  if (!tokenOk(body?.token)) return fail("BAD_REQUEST", "That isn't an FCM token.", 400);
  await admin.from("fcm_tokens").delete().eq("token", body.token);
  return Response.json({ ok: true }, { headers: noStore });
}
