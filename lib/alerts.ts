/**
 * Trade alerts: the notification (browser and FCM push) and the Telegram
 * message for a new setup, built from the same numbers. Pure, shared by the
 * dashboard (hooks/useSetupAlerts.ts) and the server's broadcast
 * (lib/server/alert-dispatch.ts).
 */
import { isChartTimeframe } from "./candles";
import { fmtLevel, fmtUtcTime } from "./format";
import { DICTIONARIES, type Lang } from "./i18n/dictionary";
import type { ActiveSetup, SetupPattern } from "./signal/setups/types";

export const ALERT_TITLE = "🚨 XAU/USD High-Probability Trade Alert";
export const MIN_ALERT_RR = 2;

const PATTERNS: readonly SetupPattern[] = ["flag", "false-breakout", "perfect-order", "spike-high1", "high2-ema"];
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
export const ALERT_WINDOW_MS = 5 * 60_000;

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

/** The Telegram message (HTML parse mode). Every value is a number or a fixed phrase, escaped anyway. */
export function telegramMessage(setup: ActiveSetup, lang: Lang): string {
  const t = DICTIONARIES[lang];
  const d = t.decision;
  const long = setup.side === "long";
  const { entry, stopLoss, takeProfit, rewardToRisk } = setup.levels;
  const lines = [
    `🚨 <b>${escapeHtml(ALERT_TITLE.replace(/^🚨\s*/, ""))}</b>`,
    "",
    `${long ? "🟢" : "🔴"} <b>${escapeHtml(d.side(long).toUpperCase())}</b> · ${escapeHtml(d.pattern[setup.pattern](long))}`,
    escapeHtml(d.triggered(setup.tf, setup.directionTf, fmtUtcTime(setup.triggeredAt))),
    "",
    `${escapeHtml(d.entry)}: <code>${fmtLevel(entry)}</code>`,
    `${escapeHtml(d.stopLoss)} (SL): <code>${fmtLevel(stopLoss)}</code>`,
    `${escapeHtml(d.takeProfit)} (TP): <code>${fmtLevel(takeProfit)}</code>`,
    `${escapeHtml(d.rr)}: <b>${rewardToRisk.toFixed(1)} : 1</b>`,
    "",
    `🔒 ${escapeHtml(d.lock)}`,
  ];
  return lines.join("\n");
}

/**
 * A setup from an untrusted request, checked field by field: only known
 * values and finite numbers on the right sides of the entry, reward at least
 * twice the risk. Returns null for anything else.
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
  return {
    id: s.id,
    side: s.side,
    tf: s.tf,
    directionTf: s.directionTf,
    pattern: s.pattern as SetupPattern,
    triggeredAt: new Date(s.triggeredAt).toISOString(),
    levels: { entry: l.entry, stopLoss: l.stopLoss, takeProfit: l.takeProfit, rewardToRisk: Math.round(rr * 100) / 100 },
  };
}
