/**
 * Saved trades (public.user_trades, supabase/user-trades.sql) and their background TP / SL
 * check. Server-only.
 *
 * checkTradeLevels runs on every call of the alert job (/api/cron/setup-alerts, every 2 minutes
 * from the price relay), with the relay's recent spot prices (one a second, last 30 minutes):
 *
 *   1. Each open trade is compared with the prices since it was saved (findLevelHit). The first
 *      price at or through its stop or target closes it: an update that only matches while the
 *      trade is still open, so of two runs (or a run and the user's Close) only one wins. The
 *      status change is what makes the alert go out once.
 *   2. Every TP / SL close of the last hour whose alert is still pending (this run's and earlier
 *      failures) goes to the owner's Telegram, in their language, if they may get alerts
 *      (Premium, the admin or the owner), have the bell on and Telegram linked. Otherwise the
 *      alert is marked skipped. A failed send is retried on the next runs, up to 3 tries; each
 *      try is claimed first, so overlapping runs never send the same alert twice.
 */
import "server-only";
import { fmtPrice } from "../format";
import { DICTIONARIES } from "../i18n/dictionary";
import { CLOSED_LIST_MS, findLevelHit, type SavedTrade, type TradeSide } from "../user-trades";
import { allowedUserIds, pool } from "./alert-access";
import type { getSupabaseAdmin } from "./supabase-admin";
import type { SpotTrade } from "./spot-basis";
import { sendTelegram, telegramConfigured } from "./telegram";

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

export const TRADE_COLUMNS =
  "id, user_id, setup_id, side, entry, stop_loss, take_profit, lots, status, close_reason, close_price, closed_at, alert, alert_attempts, created_at";

interface Row {
  id: string;
  user_id: string;
  setup_id: string | null;
  side: TradeSide;
  entry: number | string;
  stop_loss: number | string;
  take_profit: number | string;
  lots: number | string | null;
  status: "open" | "closed";
  close_reason: SavedTrade["closeReason"];
  close_price: number | string | null;
  closed_at: string | null;
  alert: SavedTrade["alert"];
  alert_attempts: number;
  created_at: string;
}

// numeric columns can arrive as strings.
const num = (v: number | string) => Number(v);
const numOrNull = (v: number | string | null) => (v === null ? null : Number(v));

export function toSavedTrade(r: Row): SavedTrade {
  return {
    id: r.id,
    setupId: r.setup_id,
    side: r.side,
    entry: num(r.entry),
    stopLoss: num(r.stop_loss),
    takeProfit: num(r.take_profit),
    lots: numOrNull(r.lots),
    status: r.status,
    closeReason: r.close_reason,
    closePrice: numOrNull(r.close_price),
    closedAt: r.closed_at,
    createdAt: r.created_at,
    alert: r.alert,
  };
}

/** The user's open trades (newest first), then those closed in the last week (latest first, at most 20). */
export async function listTrades(admin: Admin, userId: string, now = Date.now()): Promise<SavedTrade[]> {
  const since = new Date(now - CLOSED_LIST_MS).toISOString();
  const [open, closed] = await Promise.all([
    admin.from("user_trades").select(TRADE_COLUMNS).eq("user_id", userId).eq("status", "open").order("created_at", { ascending: false }),
    admin
      .from("user_trades")
      .select(TRADE_COLUMNS)
      .eq("user_id", userId)
      .eq("status", "closed")
      .gte("closed_at", since)
      .order("closed_at", { ascending: false })
      .limit(20),
  ]);
  if (open.error || closed.error) throw new Error((open.error ?? closed.error)!.message);
  return [...((open.data ?? []) as Row[]), ...((closed.data ?? []) as Row[])].map(toSavedTrade);
}

/** The Telegram message for a TP / SL close (HTML parse mode; only numbers and fixed phrases). */
export function tradeHitMessage(trade: SavedTrade, lang: "en" | "mn"): string {
  const t = DICTIONARIES[lang];
  const s = t.saved.telegram;
  const tp = trade.closeReason === "tp";
  const side = trade.side === "long" ? t.decision.side(true) : t.decision.side(false);
  return [
    `${tp ? "🎯" : "🛑"} <b>${s.hit(tp ? "TP" : "SL", fmtPrice(trade.closePrice ?? (tp ? trade.takeProfit : trade.stopLoss)))}</b>`,
    s.detail(side, fmtPrice(trade.entry), fmtPrice(trade.stopLoss), fmtPrice(trade.takeProfit)),
    "",
    s.closed,
    "",
    `<i>${t.legal.telegramFooter}</i>`,
  ].join("\n");
}

export interface TradeCheckResult {
  /** Open trades compared with the prices. */
  open: number;
  /** Trades this run closed at their stop or target. */
  closed: number;
  alerts: { sent: number; skipped: number; failed: number; retry: number };
}

const ALERT_RETRY_MS = 3600_000;
const MAX_ATTEMPTS = 3;

export async function checkTradeLevels(admin: Admin, samples: readonly SpotTrade[], now = Date.now()): Promise<TradeCheckResult> {
  const result: TradeCheckResult = { open: 0, closed: 0, alerts: { sent: 0, skipped: 0, failed: 0, retry: 0 } };

  // 1. Close the trades whose stop or target the price reached.
  if (samples.length > 0) {
    // Every open trade, 1,000 at a time (Supabase's page size).
    const rows: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from("user_trades").select(TRADE_COLUMNS).eq("status", "open").order("id").range(from, from + 999);
      if (error) throw new Error(`open trades: ${error.message}`);
      rows.push(...((data ?? []) as Row[]));
      if (!data || data.length < 1000) break;
    }
    const open = rows.map(toSavedTrade);
    result.open = open.length;
    for (const trade of open) {
      const hit = findLevelHit(trade, samples, Date.parse(trade.createdAt));
      if (!hit) continue;
      const { data: won, error: closeError } = await admin
        .from("user_trades")
        .update({ status: "closed", close_reason: hit.reason, close_price: Math.round(hit.price * 100) / 100, closed_at: new Date(hit.at).toISOString() })
        .eq("id", trade.id)
        .eq("status", "open")
        .select("id");
      if (closeError) console.error("[trades] close:", closeError.message);
      else if (won && won.length > 0) result.closed++;
    }
  }

  // 2. Alert every TP / SL close still pending (this run's and earlier failed sends).
  const { data: pendingData, error: pendingError } = await admin
    .from("user_trades")
    .select(TRADE_COLUMNS)
    .eq("status", "closed")
    .is("alert", null)
    .in("close_reason", ["tp", "sl"])
    .gte("closed_at", new Date(now - ALERT_RETRY_MS).toISOString())
    .lt("alert_attempts", MAX_ATTEMPTS);
  if (pendingError) throw new Error(`pending alerts: ${pendingError.message}`);
  const pending = (pendingData ?? []) as Row[];
  if (pending.length === 0) return result;

  const userIds = [...new Set(pending.map((r) => r.user_id))];
  const [allowed, prefs] = await Promise.all([
    allowedUserIds(admin, userIds),
    admin.from("notification_preferences").select("user_id, enabled, lang, telegram_chat_id").in("user_id", userIds),
  ]);
  if (prefs.error) throw new Error(`preferences: ${prefs.error.message}`);
  const prefOf = new Map(
    ((prefs.data ?? []) as { user_id: string; enabled: boolean; lang: string; telegram_chat_id: number | null }[]).map((p) => [p.user_id, p]),
  );

  const mark = (id: string, patch: Record<string, unknown>) => admin.from("user_trades").update(patch).eq("id", id);
  const gone: number[] = [];
  await pool(pending, 10, async (row) => {
    const p = prefOf.get(row.user_id);
    // Claim this attempt first: of two overlapping runs, only the one whose update matches the
    // attempt count it read goes on, so an alert is never sent twice.
    const attempts = row.alert_attempts + 1;
    const { data: claimed, error: claimError } = await admin
      .from("user_trades")
      .update({ alert_attempts: attempts })
      .eq("id", row.id)
      .is("alert", null)
      .eq("alert_attempts", row.alert_attempts)
      .select("id");
    if (claimError || !claimed || claimed.length === 0) return;

    const chat = p?.telegram_chat_id ?? null;
    if (!telegramConfigured || !allowed.has(row.user_id) || !p?.enabled || chat === null) {
      await mark(row.id, { alert: "skipped" });
      result.alerts.skipped++;
      return;
    }
    const res = await sendTelegram(chat, tradeHitMessage(toSavedTrade(row), p.lang === "mn" ? "mn" : "en"));
    if (res.ok) {
      await mark(row.id, { alert: "sent" });
      result.alerts.sent++;
    } else if (res.gone) {
      gone.push(chat);
      await mark(row.id, { alert: "skipped" });
      result.alerts.skipped++;
    } else {
      // Left pending for the next run, unless that was the last try.
      if (attempts >= MAX_ATTEMPTS) {
        await mark(row.id, { alert: "failed" });
        result.alerts.failed++;
      } else result.alerts.retry++;
      console.error("[trades] telegram:", res.reason);
    }
  });
  // Chats that blocked the bot (or are gone) are unlinked, as for setup alerts.
  if (gone.length) {
    await admin.from("notification_preferences").update({ telegram_chat_id: null, telegram_username: null, telegram_linked_at: null }).in("telegram_chat_id", gone);
  }
  if (result.closed || result.alerts.sent) console.info(JSON.stringify({ event: "trades.levels", ...result }));
  return result;
}
