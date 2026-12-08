// Deep Research Engine, module Technical (descriptive). Completed-bar facts at an as-of bar: trend/momentum/volatility formulas and swing
// structure. Nothing here is a signal, a score or a forecast: Murphy's readings (overbought, divergence, "trend continues") are
// predictive claims with no data in the source (vault: Moving Averages, Oscillators, Trend and Market Structure; Aronson sets the
// standard), so only the FORMULA values and the descriptive swing labels are reported.
import { holesInLast, num, type Prepared } from "./context.mts";
import { iso, type Convention, type ModuleResult } from "./types.mts";

export const TECHNICAL_CONVENTIONS: Convention[] = [
  { name: "EMA 20/50 order and distance in ATR", source: "Moving Averages; Murphy ch. 9, pdf pp. 188-201 (lengths are Murphy's/engine's, no evidence for them)", tag: "Opinion · descriptive", evidence: "none in the source", use: "formula only" },
  { name: "RSI(14), stochastic %K(14), ROC(10), MACD(12,26,9)", source: "Oscillators; Murphy ch. 10, pdf pp. 214-239 (formulas); extremes and divergence are predictive claims and are NOT used", tag: "Opinion · descriptive", evidence: "none in the source", use: "formula only" },
  { name: "Bollinger(20, 2): %b and bandwidth", source: "Moving Averages; Murphy ch. 9, pdf p. 199 (the '95% inside 2 sd' holds only for normal data; Aronson ch. 6 pp. 302-306: returns are heavier-tailed)", tag: "Opinion · descriptive", evidence: "none in the source", use: "formula only" },
  { name: "Swing structure HH/LH/HL/LL from confirmed 2-bar pivots", source: "Trend and Market Structure; Murphy ch. 4, pdf pp. 62-67; Aronson ch. 1 p. 16 (a trend is objective only once programmed; random series produce the same look, ch. 2 pp. 83-86)", tag: "Opinion · descriptive", evidence: "none in the source", use: "descriptive label only" },
  { name: "ADX(14), +DI, -DI, ATR(14)", source: "Wilder's definitions as restated in docs/STRATEGY_RULES.md (Lien ch. 8, Table 8.2); the vault's Lien notes cover ch. 8 pp. 91-100 only", tag: "Opinion · descriptive", evidence: "none in the source", use: "formula only" },
];

export interface TechnicalFacts {
  tf: string;
  barOpenUtc: string;
  barCloseUtc: string;
  close: number;
  ema20: number | null;
  ema50: number | null;
  ema20MinusEma50InAtr: number | null;
  closeMinusEma50InAtr: number | null;
  rsi14: number | null;
  macdLine: number | null;
  macdHist: number | null;
  stochK14: number | null;
  roc10Pct: number | null;
  bollPctB: number | null;
  bollBandwidth: number | null;
  adx14: number | null;
  plusDi14: number | null;
  minusDi14: number | null;
  atr14: number | null;
  atrPctOfClose: number | null;
  /** Percent change of the close over the last 1, 5 and 20 bars (trailing, already realised). */
  trailingReturnPct: { bars1: number | null; bars5: number | null; bars20: number | null };
  /** From the last two pivots CONFIRMED by this bar (a pivot needs 2 later bars): HH/LH/EQ for highs, HL/LL/EQ for lows. */
  structure: { highs: "HH" | "LH" | "EQ" | null; lows: "HL" | "LL" | "EQ" | null; lastConfirmedHighUtc: string | null; lastConfirmedLowUtc: string | null };
  holesInLast50Bars: number;
}

const lastTwo = (ps: Array<{ confirmedAt: number; price: number; index: number }>, i: number) => {
  const known = ps.filter((x) => x.confirmedAt <= i);
  return known.length >= 2 ? [known[known.length - 2], known[known.length - 1]] : known.length === 1 ? [null, known[0]] : [null, null];
};
const pct = (a: number, b: number) => (b !== 0 ? (100 * (a - b)) / b : NaN);

export function technicalAt(p: Prepared, i: number): ModuleResult<TechnicalFacts> {
  const c = p.s.candles[i];
  const a = p.atr14[i];
  const missing: string[] = [];
  const need = (name: string, v: number) => {
    if (!Number.isFinite(v)) missing.push(`${name}: not enough bars yet`);
  };
  for (const [n, v] of [["ema50", p.ema50[i]], ["rsi14", p.rsi14[i]], ["macd", p.macdHist[i]], ["adx14", p.adx14[i]], ["atr14", a], ["bollinger", p.bollPctB[i]]] as const) need(n, v);
  const [h0, h1] = lastTwo(p.pivHighs, i);
  const [l0, l1] = lastTwo(p.pivLows, i);
  const hs = h0 && h1 ? (h1.price > h0.price ? "HH" : h1.price < h0.price ? "LH" : "EQ") : null;
  const ls = l0 && l1 ? (l1.price > l0.price ? "HL" : l1.price < l0.price ? "LL" : "EQ") : null;
  if (hs === null || ls === null) missing.push("swing structure: fewer than two confirmed pivots of one kind");
  const ret = (n: number) => (i - n >= 0 ? num(pct(p.closes[i], p.closes[i - n]), 4) : null);
  const facts: TechnicalFacts = {
    tf: p.s.tf,
    barOpenUtc: iso(c.time),
    barCloseUtc: iso(c.time + p.periodSec),
    close: c.close,
    ema20: num(p.ema20[i]),
    ema50: num(p.ema50[i]),
    ema20MinusEma50InAtr: a > 0 ? num((p.ema20[i] - p.ema50[i]) / a, 4) : null,
    closeMinusEma50InAtr: a > 0 ? num((c.close - p.ema50[i]) / a, 4) : null,
    rsi14: num(p.rsi14[i], 4),
    macdLine: num(p.macdLine[i]),
    macdHist: num(p.macdHist[i]),
    stochK14: num(p.stochK14[i], 4),
    roc10Pct: num(p.roc10[i], 4),
    bollPctB: num(p.bollPctB[i], 4),
    bollBandwidth: num(p.bollBandwidth[i], 6),
    adx14: num(p.adx14[i], 4),
    plusDi14: num(p.plusDi14[i], 4),
    minusDi14: num(p.minusDi14[i], 4),
    atr14: num(a),
    atrPctOfClose: num(p.atrPct[i], 6),
    trailingReturnPct: { bars1: ret(1), bars5: ret(5), bars20: ret(20) },
    structure: { highs: hs, lows: ls, lastConfirmedHighUtc: h1 ? iso(p.s.candles[h1.index].time) : null, lastConfirmedLowUtc: l1 ? iso(p.s.candles[l1.index].time) : null },
    holesInLast50Bars: holesInLast(p, i),
  };
  return {
    module: "technical",
    asOfUtc: iso(c.time + p.periodSec),
    status: missing.length === 0 ? "ok" : "partial",
    facts,
    missing,
    caveats: ["bid-side OHLC from a MetaQuotes demo feed; bar times converted from the broker server clock", "formula values only: no reading of them is a forecast"],
    conventions: TECHNICAL_CONVENTIONS,
  };
}
