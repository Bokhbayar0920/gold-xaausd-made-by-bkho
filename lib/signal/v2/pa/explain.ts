/**
 * Plain-language basis of an R003 signal: which frozen rule fired at which price and time. Pure text built from the
 * published structure (no recomputation, no new rule). Used by the Telegram message and the /pa page.
 */
import type { PaSignal } from "./types";

export type PaLang = "mn" | "en";

/** The structure of a setup that the ledger keeps next to the published levels. */
export type PaBasis = Pick<PaSignal, "keyZone" | "sweep" | "bos" | "zone" | "trigger">;
export type ExplainInput = PaBasis & Pick<PaSignal, "side" | "sweepTf" | "entry" | "stopLoss" | "takeProfit" | "rewardToRisk">;

const p2 = (x: number) => x.toFixed(2);
const at = (sec: number) => new Date(sec * 1000).toISOString().replace("T", " ").slice(5, 16) + " UTC";

export function explainSetup(x: ExplainInput, lang: PaLang): string[] {
  const buy = x.side === "BUY";
  const kz = x.keyZone;
  const lo = Math.min(x.zone.low, x.zone.high);
  const hi = Math.max(x.zone.low, x.zone.high);
  if (lang === "mn") {
    const sw = buy ? "доод цэг (swing low)" : "дээд цэг (swing high)";
    return [
      `1) Том чиглэл: W1, D1, H4, H1 дөрвөн timeframe бүгд ${buy ? "өсөх" : "уруудах"} чиглэлтэй тул зөвхөн ${buy ? "BUY" : "SELL"}.`,
      `2) Түлхүүр бүс: ${kz.tf}-ийн ${sw} ${p2(kz.swingPrice)} (${at(kz.swingTime)}) орчмын ${p2(kz.low)}–${p2(kz.high)} бүс. Үнэ H4 мужийн ${buy ? "хямд (discount)" : "үнэтэй (premium)"} 40%-д байна.`,
      `3) Liquidity sweep (${x.sweepTf}): өмнөх ${sw} ${p2(x.sweep.sweptLevel)} (${at(x.sweep.sweptTime)})-ийг ${at(x.sweep.time)} бар ${buy ? "доош" : "дээш"} цоолж ${p2(x.sweep.extreme)} хүрээд буцаж хаагдсан: ${buy ? "доор байсан stop-уудыг цуглуулсан" : "дээр байсан stop-уудыг цуглуулсан"}.`,
      `4) Хүчтэй BOS (${x.sweepTf}): ${at(x.bos.time)} бар ${p2(x.bos.sweptSwing)}-ыг ${buy ? "дээш" : "доош"} хаалтаар эвдсэн (бие ≥ 60%, хэмжээ ≥ 1 ATR): чиглэл эргэснийг баталсан.`,
      `5) Орох бүс: M5 ${x.zone.kind === "FVG" ? "FVG (үнийн цоорхой)" : "Order Block"} ${p2(lo)}–${p2(hi)}. M1 бар бүс рүү эргэн орж ${at(x.trigger.closeTime)}-д ${buy ? "дээш" : "доош"} хаагдсан (retest).`,
      `6) Entry ${p2(x.entry)}. SL ${p2(x.stopLoss)} нь sweep-ийн ${buy ? "доод" : "дээд"} хошууны цаана (0.20 ATR + spread). TP ${p2(x.takeProfit)} нь хамгийн ойр хөндөгдөөгүй H1/H4/D1 swing. R:R = 1 : ${p2(x.rewardToRisk)}.`,
    ];
  }
  const sw = buy ? "swing low" : "swing high";
  return [
    `1) Direction: W1, D1, H4 and H1 all agree ${buy ? "up" : "down"}, so ${buy ? "BUY" : "SELL"} only.`,
    `2) Key zone: ${kz.tf} ${sw} ${p2(kz.swingPrice)} (${at(kz.swingTime)}), zone ${p2(kz.low)}-${p2(kz.high)}. Price is in the ${buy ? "discount" : "premium"} 40% of the H4 range.`,
    `3) Liquidity sweep (${x.sweepTf}): the bar of ${at(x.sweep.time)} ${buy ? "broke below" : "broke above"} the earlier ${sw} ${p2(x.sweep.sweptLevel)} (${at(x.sweep.sweptTime)}), reached ${p2(x.sweep.extreme)} and closed back inside.`,
    `4) Strong BOS (${x.sweepTf}): the bar of ${at(x.bos.time)} closed ${buy ? "above" : "below"} ${p2(x.bos.sweptSwing)} (body >= 60% of range, range >= 1 ATR).`,
    `5) Entry zone: M5 ${x.zone.kind} ${p2(lo)}-${p2(hi)}, retested by an M1 bar that closed at ${at(x.trigger.closeTime)}.`,
    `6) Entry ${p2(x.entry)}. SL ${p2(x.stopLoss)} beyond the sweep extreme (0.20 ATR + spread). TP ${p2(x.takeProfit)} is the nearest unswept H1/H4/D1 swing. R:R = 1 : ${p2(x.rewardToRisk)}.`,
  ];
}
