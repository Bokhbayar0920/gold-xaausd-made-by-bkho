/**
 * Sends one trade alert to every channel, once per setup, whoever asks first:
 * the open dashboard (/api/telegram-alert) or the background job
 * (/api/cron/setup-alerts). Server-only.
 *
 *   1. Claim the setup id in public.alert_log (primary key): a second claim,
 *      from any server instance, fails, so the alert never goes out twice.
 *   2. Telegram to TELEGRAM_CHAT_ID (the owner), when configured.
 *   3. Web Push to every device in public.push_subscriptions (the bell turned
 *      on), when VAPID keys are configured. Devices the push service reports
 *      gone (404/410) are removed.
 *   4. If every channel failed, the claim is released so the next run retries.
 *
 * Without a database the claim falls back to this instance's memory (best
 * effort: another instance could send again).
 */
import "server-only";
import webpush from "web-push";
import { ALERT_TITLE, alertBody, telegramMessage } from "../alerts";
import type { Lang } from "../i18n/dictionary";
import type { ActiveSetup } from "../signal/setups/types";
import { getSupabaseAdmin } from "./supabase-admin";

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
const CHAT_ID = process.env.TELEGRAM_CHAT_ID?.trim() ?? "";
export const telegramConfigured = /^\d+:[A-Za-z0-9_-]{30,}$/.test(BOT_TOKEN) && /^-?\d{3,20}$/.test(CHAT_ID);

const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
const VAPID_SUBJECT = process.env.VAPID_SUBJECT?.trim() || "mailto:alerts@golddesk.invalid";
export const pushConfigured = VAPID_PUBLIC.length > 40 && VAPID_PRIVATE.length > 20;
if (pushConfigured) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
  } catch (err) {
    console.error("[alerts] VAPID keys rejected:", err instanceof Error ? err.message : err);
  }
}

/** Language of the background job's Telegram message (the dashboard sends its own). */
export const DEFAULT_ALERT_LANG: Lang = process.env.ALERT_LANG === "mn" ? "mn" : "en";

export interface DispatchResult {
  status: "sent" | "duplicate" | "failed" | "no-channels";
  telegram?: "sent" | "failed" | "off";
  push?: { sent: number; removed: number; failed: number };
}

const memoryClaims = new Set<string>();

export async function sendTelegram(text: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (res.ok) return { ok: true };
    // Telegram's own reason (e.g. "chat not found"); the URL with the token is never logged.
    const reason = ((await res.json().catch(() => null)) as { description?: string } | null)?.description ?? `HTTP ${res.status}`;
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: "Couldn't reach Telegram." };
  }
}

async function pushAll(setup: ActiveSetup): Promise<NonNullable<DispatchResult["push"]>> {
  const result = { sent: 0, removed: 0, failed: 0 };
  const admin = getSupabaseAdmin();
  if (!pushConfigured || !admin) return result;
  const { data, error } = await admin.from("push_subscriptions").select("endpoint, p256dh, auth");
  if (error || !data) {
    console.error("[alerts] push subscriptions:", error?.message);
    return result;
  }
  const payload = JSON.stringify({ title: ALERT_TITLE, body: alertBody(setup), tag: setup.id, url: "/" });
  const ok: string[] = [];
  const gone: string[] = [];
  await Promise.all(
    (data as { endpoint: string; p256dh: string; auth: string }[]).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          TTL: 30 * 60, // a trade alert older than 30 minutes isn't worth delivering
          urgency: "high",
          timeout: 8_000,
        });
        ok.push(s.endpoint);
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.endpoint);
        else result.failed++;
      }
    }),
  );
  result.sent = ok.length;
  if (gone.length) {
    await admin.from("push_subscriptions").delete().in("endpoint", gone);
    result.removed = gone.length;
  }
  if (ok.length) await admin.from("push_subscriptions").update({ last_success_at: new Date().toISOString() }).in("endpoint", ok);
  return result;
}

/** Claim the setup; false if it was already alerted. */
async function claim(setup: ActiveSetup, source: "dashboard" | "cron"): Promise<boolean> {
  const admin = getSupabaseAdmin();
  if (!admin) {
    if (memoryClaims.has(setup.id)) return false;
    memoryClaims.add(setup.id);
    return true;
  }
  const { error } = await admin.from("alert_log").insert({ setup_id: setup.id, side: setup.side, source, payload: setup });
  if (!error) return true;
  if (error.code === "23505") return false;
  // The table is missing or the database is down: alert anyway rather than stay silent.
  console.error("[alerts] alert_log:", error.message);
  if (memoryClaims.has(setup.id)) return false;
  memoryClaims.add(setup.id);
  return true;
}

async function release(setupId: string) {
  memoryClaims.delete(setupId);
  await getSupabaseAdmin()?.from("alert_log").delete().eq("setup_id", setupId);
}

export async function dispatchSetupAlert(setup: ActiveSetup, source: "dashboard" | "cron", lang: Lang): Promise<DispatchResult> {
  if (!telegramConfigured && !pushConfigured) return { status: "no-channels" };
  if (!(await claim(setup, source))) return { status: "duplicate" };

  const [telegram, push] = await Promise.all([
    telegramConfigured ? sendTelegram(telegramMessage(setup, lang)) : Promise.resolve(null),
    pushAll(setup),
  ]);
  if (telegram && !telegram.ok) console.error("[alerts] telegram:", telegram.reason);
  const telegramState = telegram === null ? "off" : telegram.ok ? "sent" : "failed";
  if (telegramState !== "sent" && push.sent === 0) {
    await release(setup.id);
    return { status: "failed", telegram: telegramState, push };
  }
  console.info(JSON.stringify({ event: "alert.sent", setup: setup.id, source, telegram: telegramState, push }));
  return { status: "sent", telegram: telegramState, push };
}
