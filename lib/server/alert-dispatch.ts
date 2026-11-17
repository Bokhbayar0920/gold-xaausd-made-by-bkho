/**
 * Broadcasts one trade alert to every user who turned alerts on, once per
 * setup, whoever asks first: the background job (/api/cron/setup-alerts) or
 * the owner's open dashboard (/api/notifications/dispatch). Server-only.
 *
 *   1. Claim the setup id in public.alert_log (primary key): a second claim,
 *      from any server instance, fails, so the alert never goes out twice.
 *   2. Recipients: public.notification_preferences rows with enabled = true,
 *      kept only if the account may get alerts right now (lib/server/alert-access.ts:
 *      Premium, the admin, or the trading owner, read from the database).
 *   3. Telegram to each linked chat, in that user's language. Chats that
 *      blocked the bot (or are gone) are unlinked.
 *   4. FCM push to every device token of those users (Firebase Admin SDK).
 *      Tokens Firebase reports dead are deleted.
 *   5. If there were recipients but nothing was delivered, the claim is
 *      released so the next run retries.
 */
import "server-only";
import { ALERT_TITLE, alertBody, strategyAlertBody, strategyTelegramMessage, telegramMessage, watchlistTelegramMessage } from "../alerts";
import type { Lang } from "../i18n/dictionary";
import type { EarlySetup, StrategySetup } from "../signal/multi/types";
import type { ActiveSetup } from "../signal/setups/types";
import { allowedUserIds, pool } from "./alert-access";
import { fcmConfigured, sendFcm } from "./fcm";
import { getSupabaseAdmin } from "./supabase-admin";
import { sendTelegram, telegramConfigured } from "./telegram";

export { fcmConfigured } from "./fcm";
export { telegramConfigured } from "./telegram";

export interface DispatchResult {
  status: "sent" | "duplicate" | "failed" | "no-channels" | "no-recipients" | "no-database";
  /** Users who get it. */
  recipients?: number;
  /** Users with alerts switched on but no Premium (any more): skipped. */
  notPremium?: number;
  telegram?: { sent: number; failed: number; unlinked: number };
  push?: { sent: number; removed: number; failed: number };
}

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;
interface Recipient {
  user_id: string;
  lang: Lang;
  telegram_chat_id: number | null;
}

/** Every row of a select, 1,000 at a time (Supabase's page size). */
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/** One alert, whatever produced it: what's claimed in alert_log and what each channel sends. */
interface Alert {
  id: string;
  side: "long" | "short";
  payload: unknown;
  telegram: (lang: Lang) => string;
  push: { title: string; body: string; tag: string };
}

async function claim(admin: Admin, alert: Alert, source: "dashboard" | "cron"): Promise<"claimed" | "taken" | "error"> {
  const { error } = await admin.from("alert_log").insert({ setup_id: alert.id, side: alert.side, source, payload: alert.payload });
  if (!error) return "claimed";
  if (error.code === "23505") return "taken";
  console.error("[alerts] alert_log:", error.message);
  return "error";
}

/** A Strict Trend setup (the engine's own alert, unchanged). */
export function dispatchSetupAlert(setup: ActiveSetup, source: "dashboard" | "cron"): Promise<DispatchResult> {
  return broadcast(
    {
      id: setup.id,
      side: setup.side,
      payload: setup,
      telegram: (lang) => telegramMessage(setup, lang),
      push: { title: ALERT_TITLE, body: alertBody(setup), tag: setup.id },
    },
    source,
  );
}

/**
 * A validated multi-strategy setup (lib/signal/multi), only for modules whose alerts are switched on
 * (lib/server/strategy-flags.ts). Same once-only claim, recipients (Premium) and channels.
 */
export function dispatchStrategyAlert(setup: StrategySetup, source: "dashboard" | "cron"): Promise<DispatchResult> {
  return broadcast(
    {
      id: setup.id,
      side: setup.side,
      payload: setup,
      telegram: (lang) => strategyTelegramMessage(setup, lang),
      push: { title: ALERT_TITLE, body: strategyAlertBody(setup), tag: setup.id },
    },
    source,
  );
}

/**
 * A PRE-SIGNAL (watchlist) message, only with WATCHLIST_ALERTS on: clearly not a trade (no levels, its
 * own header), claimed once under "watch:<id>" so it never repeats and never collides with the trade
 * alert that may follow. A two-sided item (a squeeze, an Asian range) is logged with side "long"
 * because alert_log.side predates them; its payload says both.
 */
export function dispatchWatchAlert(e: EarlySetup, source: "dashboard" | "cron"): Promise<DispatchResult> {
  const id = `watch:${e.id}`;
  return broadcast(
    {
      id,
      side: e.side ?? "long",
      payload: { watchlist: true, ...e },
      telegram: (lang) => watchlistTelegramMessage(e, lang),
      push: { title: "👀 XAU/USD pre-signal (not a trade)", body: `${e.kind} · ${e.side ?? "either side"} · ${e.tf}`, tag: id },
    },
    source,
  );
}

async function broadcast(alert: Alert, source: "dashboard" | "cron"): Promise<DispatchResult> {
  const admin = getSupabaseAdmin();
  if (!admin) return { status: "no-database" };
  if (!telegramConfigured && !fcmConfigured) return { status: "no-channels" };
  const claimed = await claim(admin, alert, source);
  if (claimed === "taken") return { status: "duplicate" };
  if (claimed === "error") return { status: "failed" }; // can't guarantee "once": send nothing

  let recipients: Recipient[];
  let notPremium = 0;
  try {
    const switchedOn = await all<Recipient>((from, to) =>
      admin.from("notification_preferences").select("user_id, lang, telegram_chat_id").eq("enabled", true).range(from, to),
    );
    // Premium is checked now, not when the bell was switched on: a revoked plan stops alerts at once.
    const allowed = await allowedUserIds(admin, switchedOn.map((r) => r.user_id));
    recipients = switchedOn.filter((r) => allowed.has(r.user_id));
    notPremium = switchedOn.length - recipients.length;
  } catch (err) {
    // Unknown who may get it: send nothing, and let the next run retry.
    console.error("[alerts] recipients:", err instanceof Error ? err.message : err);
    await admin.from("alert_log").delete().eq("setup_id", alert.id);
    return { status: "failed" };
  }
  if (recipients.length === 0) return { status: "no-recipients", recipients: 0, notPremium };

  // Telegram: each linked chat, in its owner's language.
  const telegram = { sent: 0, failed: 0, unlinked: 0 };
  if (telegramConfigured) {
    const chats = recipients.filter((r) => r.telegram_chat_id !== null);
    const gone: number[] = [];
    await pool(chats, 10, async (r) => {
      const res = await sendTelegram(r.telegram_chat_id!, alert.telegram(r.lang === "mn" ? "mn" : "en"));
      if (res.ok) telegram.sent++;
      else {
        telegram.failed++;
        if (res.gone) gone.push(r.telegram_chat_id!);
      }
    });
    if (gone.length) {
      await admin.from("notification_preferences").update({ telegram_chat_id: null, telegram_username: null, telegram_linked_at: null }).in("telegram_chat_id", gone);
      telegram.unlinked = gone.length;
    }
  }

  // FCM: every device of every recipient.
  const push = { sent: 0, removed: 0, failed: 0 };
  if (fcmConfigured) {
    const ids = recipients.map((r) => r.user_id);
    const tokens: string[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const rows = await all<{ token: string }>((from, to) => admin.from("fcm_tokens").select("token").in("user_id", chunk).range(from, to)).catch(() => []);
      tokens.push(...rows.map((r) => r.token));
    }
    const res = await sendFcm(tokens, alert.push);
    push.sent = res.sent.length;
    push.failed = res.failed;
    if (res.dead.length) {
      await admin.from("fcm_tokens").delete().in("token", res.dead);
      push.removed = res.dead.length;
    }
    if (res.sent.length) await admin.from("fcm_tokens").update({ last_success_at: new Date().toISOString() }).in("token", res.sent);
  }

  const attempted = telegram.sent + telegram.failed + push.sent + push.failed + push.removed;
  if (attempted > 0 && telegram.sent + push.sent === 0) {
    await admin.from("alert_log").delete().eq("setup_id", alert.id);
    return { status: "failed", recipients: recipients.length, notPremium, telegram, push };
  }
  console.info(JSON.stringify({ event: "alert.sent", setup: alert.id, source, recipients: recipients.length, notPremium, telegram, push }));
  return { status: "sent", recipients: recipients.length, notPremium, telegram, push };
}
