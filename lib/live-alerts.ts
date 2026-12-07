/**
 * Alerts for the live setup engine (lib/signal/live). Pure: shared by the server's broadcast
 * (lib/server/alert-dispatch.ts), the cron job and the dashboard hook. lib/alerts.ts (the Strict Trend
 * alert text) is frozen by hash and untouched.
 *
 * One alert per setup lock id (`tf:type:side:barTime`): alert_log's primary key is the cross-instance
 * guard, AlertLedger the per-instance one so a 1 s dashboard poll or 2 min cron never re-asks the database.
 */
import { ALERT_TITLE, ALERT_WINDOW_MS, MIN_ALERT_RR } from "./alerts";
import { fmtLevel, fmtUtcTime } from "./format";
import { DICTIONARIES, type Lang } from "./i18n/dictionary";
import type { LiveSetup, LiveSetupState, LiveSetupType } from "./signal/live/types";

export interface LiveAlert {
  id: string;
  tf: LiveSetup["tf"];
  side: "long" | "short";
  direction: "BUY" | "SELL";
  setupType: LiveSetupType;
  confidence: number;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  invalidationLevel: number | null;
  rewardToRisk: number;
  triggeredAt: string;
}

export const LIVE_TYPE_NAME: Record<Lang, Record<LiveSetupType, string>> = {
  en: { "trend-pullback": "Trend pullback", "compression-breakout": "Compression breakout", "liquidity-sweep": "Liquidity sweep" },
  mn: { "trend-pullback": "Чиглэлийн эргэлт (pullback)", "compression-breakout": "Шахалтаас задрал", "liquidity-sweep": "Ликвидитийн цуглуулалт" },
};

/** A locked BUY / SELL with every level and R:R >= 2, else null. WAIT is never alertable. */
export function toLiveAlert(s: LiveSetup): LiveAlert | null {
  if (s.direction === "WAIT" || !s.id || !s.setupType || !s.triggeredAt) return null;
  const { entry, stopLoss, takeProfit } = s;
  if (entry === null || stopLoss === null || takeProfit === null) return null;
  if (![entry, stopLoss, takeProfit].every(Number.isFinite)) return null;
  const long = s.direction === "BUY";
  if (long ? !(stopLoss < entry && entry < takeProfit) : !(stopLoss > entry && entry > takeProfit)) return null;
  const rr = Math.abs(takeProfit - entry) / Math.abs(entry - stopLoss);
  if (!(rr >= MIN_ALERT_RR - 0.01)) return null;
  return {
    id: s.id,
    tf: s.tf,
    side: long ? "long" : "short",
    direction: s.direction,
    setupType: s.setupType,
    confidence: s.confidence,
    entry,
    stopLoss,
    takeProfit,
    invalidationLevel: s.invalidationLevel,
    rewardToRisk: Math.round(rr * 100) / 100,
    triggeredAt: s.triggeredAt,
  };
}

/** Whether the trigger bar closed within the alert window (later: opening the app late stays quiet). */
export function isFreshLive(a: Pick<LiveAlert, "triggeredAt">, nowMs: number): boolean {
  const at = Date.parse(a.triggeredAt);
  return Number.isFinite(at) && nowMs - at <= ALERT_WINDOW_MS && at <= nowMs + 60_000;
}

/** Every alertable setup of a state: locked BUY/SELL, R:R >= 2, fresh. */
export function alertableLive(state: LiveSetupState | undefined | null, nowMs: number): LiveAlert[] {
  return (state?.setups ?? []).map(toLiveAlert).filter((a): a is LiveAlert => a !== null && isFreshLive(a, nowMs));
}

/** Remembers which lock ids were already handled in this process. */
export class AlertLedger {
  private seen = new Map<string, number>();
  private max: number;
  constructor(max = 500) {
    this.max = max;
  }
  /** True the first time an id is offered, false after. */
  firstTime(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.set(id, Date.now());
    if (this.seen.size > this.max) this.seen.delete(this.seen.keys().next().value as string);
    return true;
  }
  /** Forget an id (its send failed: the next run retries). */
  forget(id: string): void {
    this.seen.delete(id);
  }
  has(id: string): boolean {
    return this.seen.has(id);
  }
}

/** A lock id from an untrusted request: `tf:type:side:barTime`. */
export const LIVE_ID_PATTERN = /^(1m|5m|15m|30m|1H|4H|1D|1W):(trend-pullback|compression-breakout|liquidity-sweep):(long|short):\d{6,12}$/;

export function liveAlertBody(a: LiveAlert): string {
  return `[${a.direction}] ${a.tf} Entry: ${fmtLevel(a.entry)} | SL: ${fmtLevel(a.stopLoss)} | TP: ${fmtLevel(a.takeProfit)} (R:R ${a.rewardToRisk.toFixed(1)})`;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function liveTelegramMessage(a: LiveAlert, lang: Lang): string {
  const t = DICTIONARIES[lang];
  const d = t.decision;
  const long = a.side === "long";
  return [
    `🚨 <b>${escapeHtml(ALERT_TITLE.replace(/^🚨\s*/, ""))}</b>`,
    "",
    `${long ? "🟢" : "🔴"} <b>${escapeHtml(d.side(long).toUpperCase())}</b> · ${escapeHtml(LIVE_TYPE_NAME[lang][a.setupType])} · ${a.tf}`,
    escapeHtml(`${fmtUtcTime(a.triggeredAt)} · ${t.liveSetups.score} ${a.confidence}/100`),
    "",
    `${escapeHtml(d.entry)}: <code>${fmtLevel(a.entry)}</code>`,
    `${escapeHtml(d.stopLoss)} (SL): <code>${fmtLevel(a.stopLoss)}</code>`,
    `${escapeHtml(d.takeProfit)} (TP): <code>${fmtLevel(a.takeProfit)}</code>`,
    ...(a.invalidationLevel !== null ? [`${escapeHtml(t.liveSetups.invalidation)}: <code>${fmtLevel(a.invalidationLevel)}</code>`] : []),
    `${escapeHtml(d.rr)}: <b>${a.rewardToRisk.toFixed(1)} : 1</b>`,
    "",
    `🔒 ${escapeHtml(d.lock)}`,
    "",
    `<i>${escapeHtml(t.legal.telegramFooter)}</i>`,
  ].join("\n");
}
