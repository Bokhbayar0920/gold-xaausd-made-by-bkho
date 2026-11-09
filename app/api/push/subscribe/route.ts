/**
 * Web Push subscriptions for trade alerts (the 🔔 on a device).
 *
 *   POST   /api/push/subscribe  { subscription, lang }  Bearer token required: saves this device
 *   DELETE /api/push/subscribe  { endpoint }            removes this device
 *
 * DELETE needs no sign-in: the endpoint is a long private URL only that
 * device knows, so knowing it is proof enough, and a device that signed out
 * can still stop its alerts.
 */
import type { Lang } from "@/lib/i18n/dictionary";
import { pushConfigured } from "@/lib/server/alert-dispatch";
import { getSupabaseAdmin, verifyRequestUser } from "@/lib/server/supabase-admin";

const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const fail = (code: string, error: string, status: number) => Response.json({ error, code }, { status, headers: noStore });

const endpointOk = (v: unknown): v is string => typeof v === "string" && v.length <= 1000 && /^https:\/\/[^\s]+$/.test(v);
const keyOk = (v: unknown, min: number, max: number): v is string => typeof v === "string" && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+=*$/.test(v);

export async function POST(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) return fail("SIGN_IN", "Sign in first.", 401);
  const admin = getSupabaseAdmin();
  if (!pushConfigured || !admin) return fail("NOT_CONFIGURED", "Push alerts aren't set up on the server.", 503);

  const body = (await request.json().catch(() => null)) as { subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }; lang?: unknown } | null;
  const sub = body?.subscription;
  if (!endpointOk(sub?.endpoint) || !keyOk(sub?.keys?.p256dh, 40, 200) || !keyOk(sub?.keys?.auth, 10, 60)) {
    return fail("BAD_REQUEST", "That isn't a push subscription.", 400);
  }
  const lang: Lang = body?.lang === "mn" ? "mn" : "en";
  const { error } = await admin
    .from("push_subscriptions")
    .upsert({ endpoint: sub.endpoint, user_id: user.id, p256dh: sub.keys!.p256dh, auth: sub.keys!.auth, lang }, { onConflict: "endpoint" });
  if (error) {
    console.error("[push/subscribe]", error.message);
    return fail("FAILED", "Couldn't save the subscription.", 502);
  }
  return Response.json({ ok: true }, { headers: noStore });
}

export async function DELETE(request: Request) {
  const admin = getSupabaseAdmin();
  if (!admin) return fail("NOT_CONFIGURED", "The database isn't set up.", 503);
  const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (!endpointOk(body?.endpoint)) return fail("BAD_REQUEST", "That isn't a push endpoint.", 400);
  await admin.from("push_subscriptions").delete().eq("endpoint", body.endpoint);
  return Response.json({ ok: true }, { headers: noStore });
}
