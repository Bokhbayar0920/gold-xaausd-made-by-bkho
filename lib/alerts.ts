/**
 * Trade alerts: the notification (browser and FCM push) and the Telegram
 * message for a new setup, built from the same numbers. Pure, shared by the
 * dashboard (hooks/useSetupAlerts.ts) and the server's broadcast
 * (lib/server/alert-dispatch.ts).
 */
import { isChartTimeframe } from "./candles";
import { fmtLevel, fmtUtcTime } from "./format";
import { DICTIONARIES, type Lang } from "./i18n/dictionary";
import type { ActiveSetup, Confidence, SetupPattern } from "./signal/setups/types";

export const ALERT_TITLE = "🚨 XAU/USD High-Probability Trade Alert";
export const MIN_ALERT_RR = 2;

/** A trade button is refused once its setup triggered longer ago than this. */
export const EXEC_MAX_AGE_MS = 60 * 60_000;

/** Telegram inline buttons (lib/server/telegram.ts ReplyMarkup has the same shape). */
export interface AlertReplyMarkup {
  inline_keyboard: ({ text: string; callback_data: string } | { text: string; url: string })[][];
}

const openMt5Row = (appUrl: string) => (/^https:\/\//.test(appUrl) ? [[{ text: "📱 MT5 апп нээх", url: `${appUrl}/open-mt5` }]] : []);

/**
 * The buttons under a Strict Trend setup alert. `execute`: the owner's chat only, a 1-click
 * BUY/SELL whose callback carries just the setup id (the webhook reads the levels from its own record).
 * Everyone else gets the "open MT5" link only. Undefined when there is nothing to show.
 */
export function setupAlertKeyboard(setup: Pick<ActiveSetup, "id" | "side" | "pattern">, opts: { execute: boolean; appUrl: string }): AlertReplyMarkup | undefined {
  const rows: AlertReplyMarkup["inline_keyboard"] = [];
  const data = `exec:${setup.id}`;
  // Telegram's limit for callback_data is 64 bytes; Range setups never get a trade button.
  if (opts.execute && setup.pattern !== "range-bounce" && new TextEncoder().encode(data).length <= 64) {
    rows.push([{ text: setup.side === "long" ? "✅ АВАХ (BUY)" : "🔴 ЗАРАХ (SELL)", callback_data: data }]);
  }
  rows.push(...openMt5Row(opts.appUrl));
  return rows.length ? { inline_keyboard: rows } : undefined;
}

/** The buttons after a fill: breakeven and close for `ticket`, plus "open MT5" (after a close: the link only). */
export function positionKeyboard(ticket: number | null, appUrl: string): AlertReplyMarkup | undefined {
  const rows: AlertReplyMarkup["inline_keyboard"] =
    ticket === null
      ? []
      : [
          [{ text: "🛡️ SL → Entry (Breakeven)", callback_data: `be:${ticket}` }],
          [{ text: "❌ Арилжаа хаах (Close)", callback_data: `close:${ticket}` }],
        ];
  rows.push(...openMt5Row(appUrl));
  return rows.length ? { inline_keyboard: rows } : undefined;
}

/** Patterns that may be alerted: the Strict Trend detectors only (Active / Range setups are never alerted). */
const PATTERNS: readonly SetupPattern[] = ["flag", "false-breakout", "perfect-order", "spike-high1", "high2-ema"];
const CONFIDENCE_KEYS: readonly Confidence["parts"][number]["key"][] = ["touches", "adx", "rejection", "room", "rsi", "width"];
/** A setup id: "<timeframe>:<pattern>:<side>:<trigger bar UNIX seconds>". */
export const SETUP_ID_PATTERN = /^[0-9A-Za-z]{2,3}:[a-z0-9-]{3,20}:(long|short):\d{6,12}$/;

/** "[BUY] Entry: 4,111.14 | SL: 4,086.14 | TP: 4,186.14 (R:R 3.0)" */
export function alertBody(setup: ActiveSetup): string {
  const { entry, stopLoss, takeProfit, rewardToRisk } = setup.levels;
  return `[${setup.side === "long" ? "BUY" : "SELL"}] Entry: ${fmtLevel(entry)} | SL: ${fmtLevel(stopLoss)} | TP: ${fmtLevel(takeProfit)} (R:R ${rewardToRisk.toFixed(1)})`;
}

/**
 * How soon after its trigger bar closes a setup must be announced, on every timeframe. The setups
 * come from the broker's real-time MT5 data (no feed delay), the background job runs every
 * 2 minutes and candles are at most a minute old, so a new setup is seen within about 3 minutes:
 * 5 gives every setup two runs. Later than that it doesn't ring (opening the dashboard after a
 * setup started, or after the bridge was down, stays quiet).
 */
// 20 minutes: covers the 2-minute cron, a late or skipped relay run, and candle/bridge lag, so a new
// setup isn't rejected as stale between runs. Duplicates are still prevented by alert_log.
export const ALERT_WINDOW_MS = 20 * 60_000;

/** Whether a setup is new enough to announce: its trigger bar closed within ALERT_WINDOW_MS. */
export function isFreshTrigger(setup: Pick<ActiveSetup, "tf" | "triggeredAt">, nowMs: number): boolean {
  return triggerAgeMs(setup, nowMs) <= ALERT_WINDOW_MS && Date.parse(setup.triggeredAt) <= nowMs + 60_000;
}

/** Time since the setup's trigger bar closed (Infinity for a bad timestamp). */
export function triggerAgeMs(setup: Pick<ActiveSetup, "triggeredAt">, nowMs: number): number {
  const at = Date.parse(setup.triggeredAt);
  return Number.isFinite(at) ? nowMs - at : Infinity;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The Telegram message (HTML parse mode). Every value is a number or a fixed phrase, escaped anyway.
 * A range setup (Active / Range engine) says so in its trigger line and adds its confidence score
 * ("Итгэл 67/100").
 */
export function telegramMessage(setup: ActiveSetup, lang: Lang): string {
  const t = DICTIONARIES[lang];
  const d = t.decision;
  const long = setup.side === "long";
  const range = setup.pattern === "range-bounce";
  const { entry, stopLoss, takeProfit, rewardToRisk } = setup.levels;
  const lines = [
    `🚨 <b>${escapeHtml(ALERT_TITLE.replace(/^🚨\s*/, ""))}</b>`,
    "",
    `${long ? "🟢" : "🔴"} <b>${escapeHtml(d.side(long).toUpperCase())}</b> · ${escapeHtml(d.pattern[setup.pattern](long))}`,
    escapeHtml((range ? t.range.triggered : d.triggered)(setup.tf, setup.directionTf, fmtUtcTime(setup.triggeredAt))),
    "",
    `${escapeHtml(d.entry)}: <code>${fmtLevel(entry)}</code>`,
    `${escapeHtml(d.stopLoss)} (SL): <code>${fmtLevel(stopLoss)}</code>`,
    `${escapeHtml(d.takeProfit)} (TP): <code>${fmtLevel(takeProfit)}</code>`,
    `${escapeHtml(d.rr)}: <b>${rewardToRisk.toFixed(1)} : 1</b>`,
    ...(range && setup.confidence ? [`${escapeHtml(t.range.confidence)} <b>${Math.round(setup.confidence.score)}/100</b>`] : []),
    "",
    `🔒 ${escapeHtml(d.lock)}`,
  ];
  return lines.join("\n");
}

/** A confidence score from an untrusted request: known parts, finite numbers, 0-100. Null otherwise. */
function parseConfidence(v: unknown): Confidence | null {
  const c = v as Partial<Confidence> | null;
  if (!c || typeof c !== "object" || typeof c.score !== "number" || !Number.isFinite(c.score) || c.score < 0 || c.score > 100) return null;
  if (!Array.isArray(c.parts) || c.parts.length > CONFIDENCE_KEYS.length) return null;
  const parts: Confidence["parts"] = [];
  for (const p of c.parts as unknown[]) {
    const q = p as Partial<Confidence["parts"][number]> | null;
    if (!q || typeof q !== "object" || !CONFIDENCE_KEYS.includes(q.key as Confidence["parts"][number]["key"])) return null;
    if (![q.points, q.max, q.value].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    parts.push({ key: q.key!, points: q.points!, max: q.max!, value: q.value! });
  }
  return { score: Math.round(c.score), parts };
}

/**
 * A setup from an untrusted request, checked field by field: only known
 * values and finite numbers on the right sides of the entry, reward at least
 * twice the risk, and a range setup's confidence score. Returns null for anything else.
 */
export function parseAlertSetup(v: unknown): ActiveSetup | null {
  const s = v as Partial<ActiveSetup> | null;
  if (!s || typeof s !== "object") return null;
  if (typeof s.id !== "string" || !SETUP_ID_PATTERN.test(s.id)) return null;
  if (s.side !== "long" && s.side !== "short") return null;
  if (!isChartTimeframe(s.tf) || !isChartTimeframe(s.directionTf)) return null;
  if (!PATTERNS.includes(s.pattern as SetupPattern)) return null;
  if (typeof s.triggeredAt !== "string" || !Number.isFinite(Date.parse(s.triggeredAt))) return null;
  const l = s.levels;
  if (!l || ![l.entry, l.stopLoss, l.takeProfit, l.rewardToRisk].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0)) return null;
  const long = s.side === "long";
  if (long ? !(l.stopLoss < l.entry && l.entry < l.takeProfit) : !(l.stopLoss > l.entry && l.entry > l.takeProfit)) return null;
  const rr = Math.abs(l.takeProfit - l.entry) / Math.abs(l.entry - l.stopLoss);
  if (!(rr >= MIN_ALERT_RR - 0.01)) return null;
  // The id must describe the same setup.
  if (s.id.split(":")[0] !== s.tf || s.id.split(":")[1] !== s.pattern || s.id.split(":")[2] !== s.side) return null;
  // A range setup always carries its score (the message shows it); the other patterns have none.
  const confidence = s.pattern === "range-bounce" ? parseConfidence(s.confidence) : null;
  if (s.pattern === "range-bounce" && !confidence) return null;
  return {
    id: s.id,
    side: s.side,
    tf: s.tf,
    directionTf: s.directionTf,
    pattern: s.pattern as SetupPattern,
    triggeredAt: new Date(s.triggeredAt).toISOString(),
    levels: { entry: l.entry, stopLoss: l.stopLoss, takeProfit: l.takeProfit, rewardToRisk: Math.round(rr * 100) / 100 },
    ...(confidence ? { confidence } : {}),
  };
}
