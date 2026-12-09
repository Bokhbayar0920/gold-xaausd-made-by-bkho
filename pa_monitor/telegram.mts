// Minimal Telegram sender for the R003 monitor. The bot token is read once from the environment, is only ever put in
// the request URL, and is never logged: errors are reported without the URL.
export interface TelegramSender {
  configured: boolean;
  send(text: string): Promise<{ ok: boolean; reason?: string }>;
}

export function createTelegram(token: string, chatId: string, fetchFn: typeof fetch = fetch): TelegramSender {
  const configured = /^\d+:[A-Za-z0-9_-]{30,}$/.test(token) && /^-?\d+$/.test(chatId);
  return {
    configured,
    async send(text) {
      if (!configured) return { ok: false, reason: "TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID missing or malformed" };
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
            signal: AbortSignal.timeout(8_000),
          });
          if (res.ok) return { ok: true };
          const body = (await res.json().catch(() => null)) as { description?: string; parameters?: { retry_after?: number } } | null;
          if (res.status === 429 && body?.parameters?.retry_after && body.parameters.retry_after <= 5) {
            await new Promise((r) => setTimeout(r, body.parameters!.retry_after! * 1000));
            continue;
          }
          return { ok: false, reason: body?.description ?? `HTTP ${res.status}` };
        } catch {
          if (attempt === 2) return { ok: false, reason: "could not reach Telegram" };
          await new Promise((r) => setTimeout(r, 2_000));
        }
      }
      return { ok: false, reason: "Telegram kept rate limiting" };
    },
  };
}
