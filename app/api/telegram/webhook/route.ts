/**
 * POST /api/telegram/webhook: updates from the Telegram bot (set once with setWebhook,
 * see DEPLOY.md "Telegram alerts"). Telegram sends the secret_token chosen then in the
 * X-Telegram-Bot-Api-Secret-Token header; anything without it is refused.
 *
 * Private chats only:
 *   /start <code>  links this chat to the Gold Desk account that made the code
 *                  (POST /api/notifications/telegram); codes are one-time, 15 minutes
 *   /connect <code> the same, typed by hand (when a Telegram app opens the bot without
 *                  sending the code)
 *   /start         explains how to connect
 * Linking needs that one-time code, never a user id: ids aren't secret, so anyone could
 * otherwise attach their chat to someone else's account and receive its alerts.
 *   /stop          unlinks this chat
 *   /status        says whether this chat is linked and alerts are on
 * Alerts are Premium only (lib/server/alert-access.ts): a code from an account that lost
 * Premium in the meantime doesn't link, and /status says Premium is needed.
 *
 * Button presses (callback_query) under setup alerts: the owner's 1-click trade buttons
 * (lib/server/trade-exec.ts: exec / breakeven / close). Only TELEGRAM_CHAT_ID may press them.
 *
 * Always answers 200 for a valid request (Telegram retries anything else), even when
 * the reply can't be sent.
 */
import { timingSafeEqual } from "node:crypto";
import { DICTIONARIES, type Lang } from "@/lib/i18n/dictionary";
import { userAllowed } from "@/lib/server/alert-access";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";
import { sendTelegram, telegramConfigured, webhookSecret, webhookSecretStatus } from "@/lib/server/telegram";
import { handleTradeCallback, type CallbackQuery } from "@/lib/server/trade-exec";

const ok = () => Response.json({ ok: true });

function authorized(request: Request): boolean {
  if (webhookSecretStatus !== "ok") return false;
  const given = Buffer.from(request.headers.get("x-telegram-bot-api-secret-token") ?? "");
  const want = Buffer.from(webhookSecret);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Why the route can't take updates, if it can't (names only, never values). Shown in the 503 and the log. */
const notConfigured = !telegramConfigured
  ? "TELEGRAM_BOT_TOKEN is missing or malformed."
  : webhookSecretStatus === "missing"
    ? "TELEGRAM_WEBHOOK_SECRET is missing."
    : webhookSecretStatus === "short"
      ? "TELEGRAM_WEBHOOK_SECRET is shorter than 24 characters."
      : webhookSecretStatus === "bad-chars"
        ? "TELEGRAM_WEBHOOK_SECRET may only use A-Z a-z 0-9 _ - (Telegram's rule)."
        : null;

interface Update {
  callback_query?: CallbackQuery;
  message?: {
    text?: string;
    chat?: { id?: number; type?: string };
    from?: { username?: string; language_code?: string };
  };
}

const both = (pick: (t: (typeof DICTIONARIES)["en"]["telegramBot"]) => string) =>
  `${pick(DICTIONARIES.en.telegramBot)}\n\n${pick(DICTIONARIES.mn.telegramBot)}`;

export async function POST(request: Request) {
  if (notConfigured) {
    console.error("[telegram/webhook] refusing updates:", notConfigured, "Set it in Vercel and redeploy.");
    return Response.json({ error: `Not configured: ${notConfigured}` }, { status: 503 });
  }
  if (!authorized(request)) return Response.json({ error: "Forbidden." }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "No database." }, { status: 503 });

  const update = (await request.json().catch(() => null)) as Update | null;
  if (update?.callback_query && typeof update.callback_query.id === "string") {
    try {
      await handleTradeCallback(update.callback_query, admin);
    } catch (err) {
      console.error("[telegram/webhook] trade button:", err instanceof Error ? err.message : err);
    }
    return ok();
  }
  const msg = update?.message;
  const chatId = msg?.chat?.id;
  if (!msg?.text || typeof chatId !== "number" || msg.chat?.type !== "private") return ok();
  // "/start@GoldDeskBot abc" in some clients: the command without the bot's name.
  const [rawCommand, arg] = msg.text.trim().split(/\s+/, 2);
  const command = rawCommand.replace(/@\w+$/, "").toLowerCase();
  const reply = (text: string) => sendTelegram(chatId, text).catch(() => null);

  try {
    if ((command === "/start" || command === "/connect") && arg) {
      const code = /^[A-Za-z0-9_-]{16,64}$/.test(arg) ? arg : null;
      const { data } = code
        ? await admin.from("notification_preferences").select("user_id, lang, telegram_link_expires_at").eq("telegram_link_code", code).maybeSingle()
        : { data: null };
      const row = data as { user_id: string; lang: string; telegram_link_expires_at: string | null } | null;
      if (!row || !row.telegram_link_expires_at || Date.parse(row.telegram_link_expires_at) < Date.now()) {
        await reply(both((t) => t.expired));
        return ok();
      }
      const t = DICTIONARIES[(row.lang === "mn" ? "mn" : "en") as Lang].telegramBot;
      if (!(await userAllowed(admin, row.user_id))) {
        await admin.from("notification_preferences").update({ telegram_link_code: null, telegram_link_expires_at: null }).eq("user_id", row.user_id);
        await reply(t.premiumRequired);
        return ok();
      }
      // A chat belongs to one account: take it from any other account first.
      await admin
        .from("notification_preferences")
        .update({ telegram_chat_id: null, telegram_username: null, telegram_linked_at: null })
        .eq("telegram_chat_id", chatId)
        .neq("user_id", row.user_id);
      const { error } = await admin
        .from("notification_preferences")
        .update({
          telegram_chat_id: chatId,
          telegram_username: msg.from?.username ?? null,
          telegram_linked_at: new Date().toISOString(),
          telegram_link_code: null,
          telegram_link_expires_at: null,
        })
        .eq("user_id", row.user_id);
      await reply(error ? t.failed : t.linked);
      return ok();
    }

    const { data } = await admin.from("notification_preferences").select("user_id, lang, enabled").eq("telegram_chat_id", chatId).maybeSingle();
    const linked = data as { user_id: string; lang: string; enabled: boolean } | null;
    const t = linked ? DICTIONARIES[(linked.lang === "mn" ? "mn" : "en") as Lang].telegramBot : null;

    if (command === "/stop") {
      if (linked) {
        await admin.from("notification_preferences").update({ telegram_chat_id: null, telegram_username: null, telegram_linked_at: null }).eq("user_id", linked.user_id);
      }
      await reply(t ? t.stopped : both((x) => x.notLinked));
    } else if (command === "/status") {
      if (!t) await reply(both((x) => x.notLinked));
      else if (!(await userAllowed(admin, linked!.user_id))) await reply(t.premiumRequired);
      else await reply(linked!.enabled ? t.statusOn : t.statusOff);
    } else {
      // "/start" without a code, or anything else.
      await reply(t ? t.help : both((x) => x.howTo));
    }
  } catch (err) {
    console.error("[telegram/webhook]", err instanceof Error ? err.message : err);
  }
  return ok();
}
