/**
 * Trade alerts: the notification (browser and FCM push) and the Telegram
 * message for a new setup, built from the same numbers. Pure, shared by the
 * dashboard (hooks/useSetupAlerts.ts) and the server's broadcast
 * (lib/server/alert-dispatch.ts).
 */
import { isChartTimeframe } from "./candles";
import { fmtLevel, fmtUtcTime } from "./format";
import { DICTIONARIES, type Lang } from "./i18n/dictionary";
import type { EarlySetup, StrategySetup } from "./signal/multi/types";
import type { ActiveSetup, Confidence, SetupPattern } from "./signal/setups/types";

export const ALERT_TITLE = "🚨 XAU/USD High-Probability Trade Alert";
export const MIN_ALERT_RR = 2;

/** Patterns that may be alerted: the Strict Trend detectors only (Active / Range setups are never alerted). */
const PATTERNS: readonly SetupPattern[] = ["flag", "false-breakout", "perfect-order", "spike-high1", "high2-ema"];
/** The multi-regime engine's other modules (alerted only through its own rules, re-checked on the server). */
const MULTI_PATTERNS: readonly SetupPattern[] = ["fvg", "liquidity-sweep", "asian-range", "mean-reversion", "volatility-expansion"];
/** A multi-regime setup id: "<strategy>:<timeframe>:<variant>:<side>:<trigger bar UNIX seconds>". */
export const MULTI_SETUP_ID_PATTERN = /^[a-z-]{3,24}:[0-9A-Za-z]{2,3}:[a-z]{4,14}:(long|short):\d{6,12}$/;
const CONFIDENCE_KEYS: readonly Confidence["parts"][number]["key"][] = ["touches", "adx", "rejection", "room", "rsi", "width"];
/** A setup id: "<timeframe>:<pattern>:<side>:<trigger bar UNIX seconds>". */
export const SETUP_ID_PATTERN = /^[0-9A-Za-z]{2,3}:[a-z0-9-]{3,20}:(long|short):\d{6,12}$/;

/** "[BUY] Entry: 4,111.14 | SL: 4,086.14 | TP: 4,186.14 (R:R 3.0)" */
export function alertBody(setup: ActiveSetup): string {
  const { entry, stopLoss, takeProfit, rewardToRisk } = setup.levels;
  return `[${setup.side === "long" ? "BUY" : "SELL"}] Entry: ${fmtLevel(entry)} | SL: ${fmtLevel(stopLoss)} | TP: ${fmtLevel(takeProfit)} (R:R ${rewardToRisk.toFixed(1)})`;
}

/** A multi-strategy setup's push line: "[BUY] Fair Value Gap 15m · Entry: … | SL: … | TP: … (R:R 2.4)". */
export function strategyAlertBody(s: StrategySetup): string {
  return `[${s.direction}] ${s.name} ${s.tf} · Entry: ${fmtLevel(s.entry)} | SL: ${fmtLevel(s.stopLoss)} | TP: ${fmtLevel(s.takeProfit)} (R:R ${s.rewardToRisk.toFixed(1)})`;
}

/**
 * The Telegram message for a validated multi-strategy setup (HTML parse mode): XAUUSD, BUY/SELL,
 * strategy, market regime, timeframe, entry, stop, target, R:R, the confirmations and the trigger
 * time, then the analytics-not-advice footer. Strategy names and confirmation sentences are the
 * engine's English, like the rest of its prose.
 */
export function strategyTelegramMessage(s: StrategySetup, lang: Lang): string {
  const t = DICTIONARIES[lang];
  const d = t.decision;
  const m = t.multi;
  const long = s.side === "long";
  const lines = [
    `🚨 <b>${escapeHtml(ALERT_TITLE.replace(/^🚨\s*/, ""))}</b>`,
    "",
    `${long ? "🟢" : "🔴"} <b>XAUUSD ${escapeHtml(s.direction)}</b> · ${escapeHtml(s.name)}`,
    `${escapeHtml(m.regimeLabel)}: <b>${escapeHtml(m.regime[s.regime])}</b> · ${escapeHtml(m.timeframe)}: <b>${escapeHtml(s.tf)}</b>`,
    `${escapeHtml(m.triggered)}: ${escapeHtml(`${s.triggeredAt.slice(0, 10)} ${fmtUtcTime(s.triggeredAt)}`)}`,
    "",
    `${escapeHtml(d.entry)}: <code>${fmtLevel(s.entry)}</code>`,
    `${escapeHtml(d.stopLoss)} (SL): <code>${fmtLevel(s.stopLoss)}</code>`,
    `${escapeHtml(d.takeProfit)} (TP): <code>${fmtLevel(s.takeProfit)}</code>`,
    `${escapeHtml(d.rr)}: <b>${s.rewardToRisk.toFixed(1)} : 1</b>`,
    "",
    `<b>${escapeHtml(m.why)}</b>`,
    ...s.confirmations.slice(0, 5).map((c) => `• ${escapeHtml(c.text)}`),
    "",
    `<i>${escapeHtml(t.legal.telegramFooter)}</i>`,
  ];
  return lines.join("\n");
}

/**
 * A PRE-SIGNAL watchlist message (HTML parse mode). Deliberately unlike a trade alert: no entry,
 * stop or target, a "not a trade signal" header, what has been seen, what would confirm it and what
 * cancels it. A confirmed setup is announced separately, by the trade alert.
 */
export function watchlistTelegramMessage(e: EarlySetup, lang: Lang): string {
  const t = DICTIONARIES[lang];
  const m = t.multi;
  const side = e.side === null ? m.watch.bothSides : e.side === "long" ? m.watch.buySide : m.watch.sellSide;
  const lines = [
    `👀 <b>${escapeHtml(m.watch.title)}</b>`,
    `<i>${escapeHtml(m.watch.notATrade)}</i>`,
    "",
    `<b>XAUUSD</b> · ${escapeHtml(side)} · ${escapeHtml(m.watch.kind[e.kind])}`,
    `${escapeHtml(m.regimeLabel)}: <b>${escapeHtml(m.regime[e.regime])}</b> · ${escapeHtml(m.timeframe)}: <b>${escapeHtml(e.tf)}</b>`,
    `${escapeHtml(m.watch.since)}: ${escapeHtml(`${e.since.slice(0, 10)} ${fmtUtcTime(e.since)}`)}`,
    "",
    `<b>${escapeHtml(m.watch.seen)}</b>`,
    ...e.evidence.slice(0, 4).map((x) => `• ${escapeHtml(x)}`),
    "",
    `✅ ${escapeHtml(m.watch.confirms)}: ${escapeHtml(e.trigger)}`,
    `❌ ${escapeHtml(m.watch.cancels)}: ${escapeHtml(e.invalidation)}`,
    "",
    `<i>${escapeHtml(t.legal.telegramFooter)}</i>`,
  ];
  return lines.join("\n");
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
    "",
    // Every alert says what Gold Desk is: automated analytics, not advice.
    `<i>${escapeHtml(t.legal.telegramFooter)}</i>`,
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
  const multi = MULTI_PATTERNS.includes(s.pattern as SetupPattern);
  if (typeof s.id !== "string" || !(multi ? MULTI_SETUP_ID_PATTERN : SETUP_ID_PATTERN).test(s.id)) return null;
  if (s.side !== "long" && s.side !== "short") return null;
  if (!isChartTimeframe(s.tf) || !isChartTimeframe(s.directionTf)) return null;
  if (!multi && !PATTERNS.includes(s.pattern as SetupPattern)) return null;
  if (typeof s.triggeredAt !== "string" || !Number.isFinite(Date.parse(s.triggeredAt))) return null;
  const l = s.levels;
  if (!l || ![l.entry, l.stopLoss, l.takeProfit, l.rewardToRisk].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0)) return null;
  const long = s.side === "long";
  if (long ? !(l.stopLoss < l.entry && l.entry < l.takeProfit) : !(l.stopLoss > l.entry && l.entry > l.takeProfit)) return null;
  const rr = Math.abs(l.takeProfit - l.entry) / Math.abs(l.entry - l.stopLoss);
  if (!(rr >= MIN_ALERT_RR - 0.01)) return null;
  // The id must describe the same setup.
  const parts = s.id.split(":");
  if (multi ? parts[0] !== s.pattern || parts[1] !== s.tf || parts[3] !== s.side : parts[0] !== s.tf || parts[1] !== s.pattern || parts[2] !== s.side) return null;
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
