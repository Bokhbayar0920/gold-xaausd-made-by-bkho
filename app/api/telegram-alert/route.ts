/**
 * Trade alerts sent by the open dashboard (the background job uses /api/cron/setup-alerts).
 *
 *   GET  /api/telegram-alert   { configured, allowed, push }: what this user gets
 *   POST /api/telegram-alert   { setup, lang } -> alerts every channel for that setup, once
 *
 * Authorization: Bearer <access token>. Sending is for the account owner (a user who may
 * trade); GET also tells any signed-in user whether Web Push is available.
 *
 * The dashboard sends the setup it just locked; it's checked field by field
 * (lib/alerts.ts parseAlertSetup: known values, finite numbers, reward at
 * least twice the risk) and the message is built on the server, so a request
 * can't make the bot say anything else. Delivery and "once per setup" are
 * shared with the background job (lib/server/alert-dispatch.ts).
 */
import { parseAlertSetup } from "@/lib/alerts";
import type { Lang } from "@/lib/i18n/dictionary";
import { dispatchSetupAlert, pushConfigured, telegramConfigured } from "@/lib/server/alert-dispatch";
import { verifyRequestUser } from "@/lib/server/supabase-admin";
import { canTrade } from "@/lib/server/trading-config";

const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const fail = (code: string, error: string, status: number) => Response.json({ error, code }, { status, headers: noStore });

/** Each user's recent sends: a stuck client can't flood the chat. */
const recent = new Map<string, number[]>();

export async function GET(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) return fail("SIGN_IN", "Sign in first.", 401);
  const allowed = await canTrade(user);
  return Response.json({ configured: telegramConfigured && allowed, allowed, push: pushConfigured }, { headers: noStore });
}

export async function POST(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) return fail("SIGN_IN", "Sign in first.", 401);
  if (!(await canTrade(user))) return fail("NOT_ALLOWED", "Telegram alerts are for the account owner.", 403);
  if (!telegramConfigured && !pushConfigured) {
    return fail("NOT_CONFIGURED", "Alerts aren't set up: add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID (or VAPID keys).", 503);
  }

  const body = (await request.json().catch(() => null)) as { setup?: unknown; lang?: unknown } | null;
  const setup = parseAlertSetup(body?.setup);
  if (!setup) return fail("BAD_REQUEST", "That isn't a valid setup.", 400);
  const lang: Lang = body?.lang === "mn" ? "mn" : "en";

  const now = Date.now();
  const mine = (recent.get(user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 6) return fail("TOO_MANY", "Too many alerts in the last minute.", 429);

  const result = await dispatchSetupAlert(setup, "dashboard", lang);
  if (result.status === "duplicate") return Response.json({ sent: false, duplicate: true }, { headers: noStore });
  if (result.status === "failed") return fail("SEND_FAILED", "No alert channel accepted the message. Check the server log.", 502);
  recent.set(user.id, [...mine, now]);
  return Response.json({ sent: result.status === "sent", telegram: result.telegram, push: result.push?.sent ?? 0 }, { headers: noStore });
}
