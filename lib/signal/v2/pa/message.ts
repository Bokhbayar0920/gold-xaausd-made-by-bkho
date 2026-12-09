/** Telegram texts of the R003 monitor (HTML parse mode). Pure. Prices come from the signal, never recomputed. */
import { explainSetup } from "./explain";
import { PA_SYSTEM } from "./params";
import type { PaSignal, PaState } from "./types";

export type PaLang = "mn" | "en";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const p2 = (x: number) => x.toFixed(2);
const hhmm = (sec: number) => new Date(sec * 1000).toISOString().slice(11, 16) + " UTC";

const T = {
  mn: {
    buy: "BUY (авах)",
    sell: "SELL (зарах)",
    entry: "Орох үнэ (Entry)",
    sl: "Тогтмол SL",
    tp: "Тогтмол TP",
    rr: "R:R",
    tfs: "8 timeframe-ийн төлөв",
    where: "Price-action байршил",
    untested: "ШАЛГАГДААГҮЙ (UNTESTED): edge нотлогдоогүй. Зөвхөн хяналтын дохио, захиалга илгээгдэхгүй.",
    err: "MT5 холболт тасарлаа",
    down: "Тасарсан хугацаа",
    reason: "Шалтгаан",
    back: "MT5 холболт сэргэлээ",
    zone: "M5 бүс",
    m1: "M1 retest хаагдсан",
  },
  en: {
    buy: "BUY",
    sell: "SELL",
    entry: "Entry",
    sl: "Fixed SL",
    tp: "Fixed TP",
    rr: "R:R",
    tfs: "8-timeframe status",
    where: "Price-action location",
    untested: "UNTESTED: no edge is claimed. A monitoring alert only; no order is placed.",
    err: "MT5 connection lost",
    down: "Down for",
    reason: "Reason",
    back: "MT5 connection restored",
    zone: "M5 zone",
    m1: "M1 retest closed",
  },
} as const;

/** One line per timeframe for the signal message. */
export function timeframeLines(s: PaSignal, st: PaState, lang: PaLang): string[] {
  const t = T[lang];
  const trend = (tf: string) => st.tf.find((x) => x.tf === tf)?.trend ?? "?";
  const other = s.sweepTf === "M15" ? "M30" : "M15";
  const prog = (tf: string) => st.progress.find((p) => p.tf === tf)?.text ?? `${tf}: -`;
  return [
    `W1 ${trend("W1")} · D1 ${trend("D1")} · H4 ${trend("H4")} · H1 ${trend("H1")}`,
    `${s.sweepTf}: sweep ${p2(s.sweep.extreme)} + BOS ${p2(s.bos.sweptSwing)}`,
    prog(other),
    `M5: ${s.zone.kind} ${p2(Math.min(s.zone.low, s.zone.high))}-${p2(Math.max(s.zone.low, s.zone.high))} (${t.zone})`,
    `M1: ${t.m1} ${hhmm(s.trigger.closeTime)}`,
  ];
}

export function signalMessage(s: PaSignal, st: PaState, lang: PaLang = "mn"): string {
  const t = T[lang];
  const buy = s.side === "BUY";
  return [
    `<b>${buy ? "🟢" : "🔴"} XAUUSD ${buy ? t.buy : t.sell}</b>  <i>${PA_SYSTEM}</i>`,
    `${t.entry}: <b>${p2(s.entry)}</b>`,
    `${t.sl}: <b>${p2(s.stopLoss)}</b>`,
    `${t.tp}: <b>${p2(s.takeProfit)}</b>`,
    `${t.rr}: <b>1 : ${p2(s.rewardToRisk)}</b>`,
    "",
    `<b>${t.tfs}</b>`,
    ...timeframeLines(s, st, lang).map(esc),
    "",
    `<b>${t.where}</b>`,
    ...explainSetup(s, lang).map(esc),
    "",
    `<i>${t.untested}</i>`,
  ].join("\n");
}

export function errorMessage(downMs: number, reason: string, lang: PaLang = "mn"): string {
  const t = T[lang];
  return [`<b>⚠️ ${t.err}</b>`, `${t.down}: ${Math.round(downMs / 1000)} s`, `${t.reason}: ${esc(reason.slice(0, 200))}`].join("\n");
}

export function recoveredMessage(downMs: number, lang: PaLang = "mn"): string {
  const t = T[lang];
  return `<b>✅ ${t.back}</b>\n${t.down}: ${Math.round(downMs / 1000)} s`;
}
