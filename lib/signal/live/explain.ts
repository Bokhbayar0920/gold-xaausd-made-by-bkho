/**
 * Builds the "why" the chart draws for a live BUY/SELL (SetupExplain in types.ts). Pure: it only repackages
 * numbers the engine already computed (the detector's geometry, the EMAs, the bias chart's ADX and swing
 * pivots) into real prices and bar open times. It adds no rule and changes no level.
 *
 * Imports no engine code (engine.ts imports this file), so the small helpers below are local.
 */
import type { Candle } from "../../types";
import type { ExplainMark, ExplainShape, SetupExplain } from "./types";

type Side = "long" | "short";

/** Detector geometry in the engine's own terms: bar indexes of the execution chart, prices in side space. */
export interface RawGeo {
  shapes: { role: ExplainShape["role"]; points: { i: number; price: number }[] }[];
  marks: { kind: Exclude<ExplainMark["kind"], "pivot-high" | "pivot-low">; i: number; price: number }[];
  pullbackPct?: number;
  boxAtr?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Index of the last bar of `b` closed by `closeSec` (-1: none). Same rule as engine.lastClosed. */
const lastClosedIdx = (b: Candle[], period: number, closeSec: number): number => {
  for (let k = b.length - 1; k >= 0; k--) if (b[k].time + period <= closeSec) return k;
  return -1;
};

/**
 * The swing pivots the bias chart's structure rule reads: 2-bar pivots in [from, to], real prices (the
 * mirrored series pivots are the same bars with high and low swapped). Same detection as engine.ts `structure`.
 */
export function biasPivots(b: Candle[], from: number, to: number): { highs: { i: number; price: number }[]; lows: { i: number; price: number }[] } {
  const highs: { i: number; price: number }[] = [];
  const lows: { i: number; price: number }[] = [];
  for (let k = Math.max(2, from); k <= to - 2; k++) {
    if (b[k].high > Math.max(b[k - 1].high, b[k - 2].high, b[k + 1].high, b[k + 2].high)) highs.push({ i: k, price: b[k].high });
    if (b[k].low < Math.min(b[k - 1].low, b[k - 2].low, b[k + 1].low, b[k + 2].low)) lows.push({ i: k, price: b[k].low });
  }
  return { highs, lows };
}

export interface ExplainInput {
  side: Side;
  bars: Candle[];
  period: number;
  /** Trigger bar index. */
  i: number;
  /** Bars [0, closed) are closed. */
  closed: number;
  geo: RawGeo | undefined;
  /** Side-space EMAs of the execution chart. */
  ema20: number[];
  ema50: number[];
  atr: number[];
  adx: number[];
  htfBars: Candle[];
  hPeriod: number;
  /** ADX of the bias chart (long series; ADX is the same for the mirror). */
  htfAdx: number[];
  stopBuffer: number;
  risk: number;
  /** Closed bars of the execution chart to carry the EMA / ADX lines over. */
  window?: number;
}

export function buildExplain(x: ExplainInput): SetupExplain {
  const { side, bars, period, i, closed, geo, htfBars, hPeriod } = x;
  const real = (v: number) => round2(side === "long" ? v : -v);
  const shapes: ExplainShape[] = (geo?.shapes ?? []).map((s) => ({ role: s.role, points: s.points.map((p) => ({ time: bars[p.i].time, price: real(p.price) })) }));
  const marks: ExplainMark[] = (geo?.marks ?? []).map((m) => ({ kind: m.kind, time: bars[m.i].time, price: real(m.price), tag: null }));
  marks.push({ kind: "trigger", time: bars[i].time, price: round2(side === "long" ? bars[i].low : bars[i].high), tag: null });

  // The bias chart's last two swing highs and lows, read at the trigger bar's close (as the engine did).
  const j = lastClosedIdx(htfBars, hPeriod, bars[i].time + period);
  if (j >= 0) {
    const { highs, lows } = biasPivots(htfBars, j - 60, j);
    const tagged = (list: { i: number; price: number }[], kind: "pivot-high" | "pivot-low") =>
      list.slice(-2).map((p, n, two): ExplainMark => ({
        kind,
        time: htfBars[p.i].time,
        price: round2(p.price),
        span: hPeriod,
        tag: n === 0 ? null : kind === "pivot-high" ? (p.price > two[0].price ? "HH" : "LH") : p.price > two[0].price ? "HL" : "LL",
      }));
    marks.push(...tagged(highs, "pivot-high"), ...tagged(lows, "pivot-low"));
  }

  const from = Math.max(0, closed - (x.window ?? 160));
  const ema20: SetupExplain["ema20"] = [];
  const ema50: SetupExplain["ema50"] = [];
  const htfAdx: SetupExplain["htfAdx"] = [];
  for (let k = from; k < closed; k++) {
    if (Number.isFinite(x.ema20[k])) ema20.push({ time: bars[k].time, value: real(x.ema20[k]) });
    if (Number.isFinite(x.ema50[k])) ema50.push({ time: bars[k].time, value: real(x.ema50[k]) });
    const h = lastClosedIdx(htfBars, hPeriod, bars[k].time + period);
    if (h >= 0 && Number.isFinite(x.htfAdx[h])) htfAdx.push({ time: bars[k].time, value: Math.round(x.htfAdx[h] * 10) / 10 });
  }

  return {
    triggerTime: bars[i].time,
    shapes,
    marks: marks.sort((a, b) => a.time - b.time),
    ema20,
    ema50,
    htfAdx,
    metrics: {
      pullbackPct: geo?.pullbackPct ?? null,
      boxAtr: geo?.boxAtr ?? null,
      atr: round2(x.atr[i]),
      stopBuffer: round2(x.stopBuffer),
      risk: round2(x.risk),
      adx: Number.isFinite(x.adx[i]) ? Math.round(x.adx[i] * 10) / 10 : null,
    },
  };
}
