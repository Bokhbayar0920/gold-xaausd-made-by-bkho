/**
 * Telegram Bot API client. Server-only: the bot token never leaves the server.
 */
import "server-only";

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
export const telegramConfigured = /^\d+:[A-Za-z0-9_-]{30,}$/.test(BOT_TOKEN);

export type TelegramResult = { ok: true } | { ok: false; reason: string; /** The user blocked the bot or the chat is gone: unlink it. */ gone: boolean };

async function call(method: string, payload: unknown): Promise<Response> {
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
}

/** Send one message (HTML parse mode). Waits out one "too many requests" (up to 5 s) and retries. */
export async function sendTelegram(chatId: number | string, text: string): Promise<TelegramResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await call("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true });
    } catch {
      return { ok: false, reason: "Couldn't reach Telegram.", gone: false };
    }
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { description?: string; parameters?: { retry_after?: number } } | null;
    const reason = body?.description ?? `HTTP ${res.status}`;
    const wait = body?.parameters?.retry_after;
    if (res.status === 429 && attempt === 0 && wait !== undefined && wait <= 5) {
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    // 403: blocked by the user or the account is deactivated; 400 "chat not found": the chat is gone.
    const gone = res.status === 403 || (res.status === 400 && /chat not found/i.test(reason));
    return { ok: false, reason, gone };
  }
  return { ok: false, reason: "Telegram kept rate limiting.", gone: false };
}

let username: string | null = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") || null;

/** The bot's @username (for t.me links): TELEGRAM_BOT_USERNAME, else asked once from Telegram. */
export async function botUsername(): Promise<string | null> {
  if (username || !telegramConfigured) return username;
  try {
    const res = await call("getMe", {});
    const body = (await res.json()) as { ok?: boolean; result?: { username?: string } };
    username = body.ok && body.result?.username ? body.result.username : null;
  } catch {
    username = null;
  }
  return username;
}
