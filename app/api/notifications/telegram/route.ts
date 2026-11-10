/**
 * Connect or disconnect the user's Telegram.
 *
 *   POST   /api/notifications/telegram  -> { url, expiresAt }
 *          A one-time link, t.me/<bot>?start=<code>, valid 15 minutes. Opening it and
 *          pressing Start sends "/start <code>" to the bot; the webhook
 *          (/api/telegram/webhook) then links that chat to this user. Sending
 *          "/connect <code>" by hand does the same.
 *   DELETE /api/notifications/telegram  -> NotificationSettings (unlinked)
 *
 * Authorization: Bearer <access token>. A link needs Premium (403 PREMIUM_REQUIRED);
 * disconnecting never does.
 */
import { randomBytes } from "node:crypto";
import type { TelegramLinkResponse } from "@/lib/notifications-api";
import { userAllowed } from "@/lib/server/alert-access";
import { fail, noStore, premiumRequired, readSettings, signedIn } from "@/lib/server/notify-route";
import { botUsername, telegramConfigured } from "@/lib/server/telegram";

const LINK_TTL_MS = 15 * 60_000;

export async function POST(request: Request) {
  const gate = await signedIn(request);
  if ("response" in gate) return gate.response;
  if (!telegramConfigured) return fail("NOT_CONFIGURED", "Telegram isn't set up on the server.", 503);
  if (!(await userAllowed(gate.admin, gate.user.id))) return premiumRequired();
  const bot = await botUsername();
  if (!bot) return fail("NOT_CONFIGURED", "Couldn't read the bot's username from Telegram.", 503);

  // 32 URL-safe characters: Telegram allows up to 64 of A-Z a-z 0-9 _ - in a start parameter.
  const code = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();
  const { error } = await gate.admin
    .from("notification_preferences")
    .upsert({ user_id: gate.user.id, telegram_link_code: code, telegram_link_expires_at: expiresAt, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) {
    console.error("[notifications/telegram]", error.message);
    return fail("FAILED", "Couldn't create the link.", 502);
  }
  return Response.json({ url: `https://t.me/${bot}?start=${code}`, code, expiresAt } satisfies TelegramLinkResponse, { headers: noStore });
}

export async function DELETE(request: Request) {
  const gate = await signedIn(request);
  if ("response" in gate) return gate.response;
  await gate.admin
    .from("notification_preferences")
    .update({ telegram_chat_id: null, telegram_username: null, telegram_linked_at: null, telegram_link_code: null, telegram_link_expires_at: null })
    .eq("user_id", gate.user.id);
  return Response.json(await readSettings(gate.admin, gate.user.id), { headers: noStore });
}
