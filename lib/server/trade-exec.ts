/**
 * The owner's 1-click trade buttons under Strict Trend Telegram alerts (Telegram callback_query updates,
 * from app/api/telegram/webhook). Server-only.
 *
 *   exec:<setupId>   market order for that alerted setup, with ITS stop loss and take profit read from
 *                    the server's own record of the alert (alert_log), never from the button (Telegram
 *                    clients can send any callback data)
 *   be:<ticket>      stop loss to the entry price (breakeven)
 *   close:<ticket>   close the position at market
 *
 * Only the owner's chat may press them: the press must come from TELEGRAM_CHAT_ID, in that chat (the
 * webhook has already checked Telegram's secret header). Everything else is refused, and nothing runs
 * when TELEGRAM_CHAT_ID isn't set. The orders go to the MT5 bridge (mt5_bridge/main.py), which has its own
 * guards: trading off unless TRADING_ENABLED=1, real-money accounts refused unless ALLOW_REAL_ACCOUNT=1,
 * a lot cap, one position per setup.
 */
import "server-only";
import { EXEC_MAX_AGE_MS, parseAlertSetup, positionKeyboard } from "../alerts";
import { fmtPrice } from "../format";
import { bridgePost } from "./mt5";
import type { getSupabaseAdmin } from "./supabase-admin";
import { answerCallbackQuery, appUrl, editTelegramMessage, ownerChatId, type ReplyMarkup } from "./telegram";

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

export interface CallbackQuery {
  id: string;
  data?: string;
  from?: { id?: number };
  message?: { message_id?: number; text?: string; chat?: { id?: number }; reply_markup?: ReplyMarkup };
}

/** Lots per order from the buttons (TRADE_ORDER_LOTS, default 0.01); the bridge caps it at its MAX_ORDER_LOTS. */
const ORDER_LOTS = (() => {
  const v = Number(process.env.TRADE_ORDER_LOTS ?? "0.01");
  return Number.isFinite(v) && v > 0 ? v : 0.01;
})();

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const SETUP_ID = /^[0-9A-Za-z]{2,3}:[a-z0-9-]{3,20}:(long|short):\d{6,12}$/;
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function handleTradeCallback(cq: CallbackQuery, admin: Admin): Promise<void> {
  const chatId = cq.message?.chat?.id;
  const messageId = cq.message?.message_id;
  // Only the owner, in the owner's chat. Nothing at all without TELEGRAM_CHAT_ID.
  if (ownerChatId === null || cq.from?.id !== ownerChatId || chatId !== ownerChatId || typeof messageId !== "number") {
    console.warn(JSON.stringify({ event: "trade.refused", reason: ownerChatId === null ? "TELEGRAM_CHAT_ID not set" : "not the owner's chat", from: cq.from?.id ?? null }));
    await answerCallbackQuery(cq.id, "Not allowed.");
    return;
  }
  const data = cq.data ?? "";
  const original = escapeHtml(cq.message?.text ?? "");
  const keep = cq.message?.reply_markup;
  const say = (line: string, markup?: ReplyMarkup) => editTelegramMessage(chatId, messageId, `${original}\n\n${line}`, markup);

  const exec = /^exec:(.+)$/.exec(data);
  if (exec) {
    const setupId = exec[1];
    if (!SETUP_ID.test(setupId)) return answerCallbackQuery(cq.id, "Unknown setup.");
    const { data: row } = await admin.from("alert_log").select("payload").eq("setup_id", setupId).maybeSingle();
    // The levels exactly as alerted, re-validated (Strict Trend only, R:R >= 2 on its own numbers).
    const setup = parseAlertSetup((row as { payload?: unknown } | null)?.payload);
    if (!setup) return answerCallbackQuery(cq.id, "This setup isn't on record (or isn't a Strict Trend setup).");
    if (Date.now() - Date.parse(setup.triggeredAt) > EXEC_MAX_AGE_MS) {
      await answerCallbackQuery(cq.id, "Too old: this setup triggered over an hour ago. Not sent.");
      await say("⏱️ <i>Not sent: the setup is over an hour old.</i>", keep);
      return;
    }
    const side = setup.side === "long" ? "BUY" : "SELL";
    await answerCallbackQuery(cq.id, `Sending ${side} to MT5…`);
    const res = await bridgePost("/api/order", { side, sl: setup.levels.stopLoss, tp: setup.levels.takeProfit, volume: ORDER_LOTS, setupId });
    console.info(JSON.stringify({ event: "trade.order", setupId, side, ok: res.ok, ...(res.ok ? { ticket: res.data.ticket, price: res.data.price } : { code: res.code }) }));
    if (!res.ok) {
      await say(`❌ <b>Order not placed</b>: ${escapeHtml(res.message)} <i>(${escapeHtml(res.code)})</i>`, keep);
      return;
    }
    const d = res.data;
    const ticket = n(d.ticket);
    await say(
      [
        `✅ <b>${side} filled</b> ${n(d.volume) ?? ORDER_LOTS} lot @ <code>${fmtPrice(n(d.price) ?? 0)}</code>`,
        `Ticket <code>#${ticket ?? "?"}</code> · SL <code>${fmtPrice(n(d.sl) ?? setup.levels.stopLoss)}</code> · TP <code>${fmtPrice(n(d.tp) ?? setup.levels.takeProfit)}</code>`,
      ].join("\n"),
      ticket !== null ? positionKeyboard(ticket, appUrl) : undefined,
    );
    return;
  }

  const be = /^be:(\d{1,20})$/.exec(data);
  if (be) {
    await answerCallbackQuery(cq.id, "Moving SL to entry…");
    const res = await bridgePost("/api/breakeven", { ticket: Number(be[1]) });
    console.info(JSON.stringify({ event: "trade.breakeven", ticket: be[1], ok: res.ok, ...(res.ok ? {} : { code: res.code }) }));
    await say(
      res.ok
        ? `🛡️ <b>SL → entry</b> <code>${fmtPrice(n(res.data.sl) ?? 0)}</code> on ticket <code>#${be[1]}</code>`
        : `❌ <b>Breakeven failed</b>: ${escapeHtml(res.message)} <i>(${escapeHtml(res.code)})</i>`,
      keep,
    );
    return;
  }

  const close = /^close:(\d{1,20})$/.exec(data);
  if (close) {
    await answerCallbackQuery(cq.id, "Closing at market…");
    const res = await bridgePost("/api/close", { ticket: Number(close[1]) });
    console.info(JSON.stringify({ event: "trade.close", ticket: close[1], ok: res.ok, ...(res.ok ? { profit: res.data.profit } : { code: res.code }) }));
    if (!res.ok) {
      await say(`❌ <b>Close failed</b>: ${escapeHtml(res.message)} <i>(${escapeHtml(res.code)})</i>`, keep);
      return;
    }
    const closed = (Array.isArray(res.data.closed) ? res.data.closed : []) as { price?: number }[];
    const profit = n(res.data.profit) ?? 0;
    await say(
      `${profit >= 0 ? "💰" : "🔻"} <b>Closed</b> ticket <code>#${close[1]}</code> @ <code>${fmtPrice(n(closed[0]?.price) ?? 0)}</code> · P/L <b>${profit >= 0 ? "+" : "−"}$${Math.abs(profit).toFixed(2)}</b>`,
      positionKeyboard(null, appUrl),
    );
    return;
  }

  await answerCallbackQuery(cq.id, "Unknown button.");
}
