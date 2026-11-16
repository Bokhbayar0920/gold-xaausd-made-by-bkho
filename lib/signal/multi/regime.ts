/**
 * Market regime detector. For every closed bar of a chart it answers: TRENDING, RANGING,
 * BREAKOUT / TRANSITION, HIGH VOLATILITY or UNCLEAR, using only that bar and the bars before it.
 *
 * Readings (all causal):
 *   ADX(14) and the DI leader             Lien ch. 8, Murphy ch. 15: above 25 and rising = trend; under 20 = range
 *   50-EMA slope, in ATR per bar           Murphy ch. 9: the moving average's direction is the trend's direction
 *   ATR(14) ÷ its 100-bar median           Murphy ch. 15 / Wilder: volatility relative to its own normal
 *   Bollinger bandwidth percentile         Murphy ch. 9: narrow bands precede a new move (the "squeeze")
 *   Swing structure                        Murphy ch. 4 (Dow): higher highs and higher lows = uptrend
 *   Bar range vs ATR, 20-bar range breaks  shock bars; Donchian breakout (Murphy ch. 9, the 4-week rule)
 *
 * Raw regime, first match wins:
 *   1. HIGH VOLATILITY  ATR ratio ≥ 1.8, or the bar's range ≥ 3 ATR (a shock)
 *   2. TRENDING         ADX ≥ 25 (≥ 20 while already trending: hysteresis), the 50-EMA sloping
 *                       at least 0.03 ATR/bar, the close on that side of it, the leading DI agreeing,
 *                       and the swing structure not pointing the other way
 *   3. BREAKOUT         the bands were squeezed (lowest 20% of their 100-bar width) in the last 12
 *                       bars, and now volatility expands (ATR ratio ≥ 1.2) or the close leaves the
 *                       last 20 bars' range
 *   4. RANGING          ADX < 20, a flat 50-EMA (|slope| ≤ 0.03 ATR/bar), volatility not expanding
 *   5. UNCLEAR          anything else
 * Confirmed regime: a new raw regime replaces the current one only after it held for 2 consecutive
 * closed bars, except HIGH VOLATILITY, which applies at once (risk first) and lasts at least 3 bars.
 * Thresholds live in config.ts REGIME_CONFIG.
 */
import type { ChartTimeframe } from "../../candles";
import { REGIME_CONFIG } from "./config";
import { barRange, percentileRank, rollingMedian, type ChartContext } from "./context";
import type { Regime, RegimeReading } from "./types";

export interface RegimeSeries {
  /** Confirmed regime per bar (what routing uses). */
  regime: Regime[];
  /** The raw rules' answer per bar. */
  raw: Regime[];
  /** Trend direction while trending (1 up, −1 down), else 0. */
  dir: number[];
  /** Bars the confirmed regime has held at bar i. */
  held: number[];
  adx: number[];
  slope: number[];
  atrRatio: number[];
  bwPct: number[];
  structure: ("up" | "down" | "mixed" | null)[];
}

/** The swing structure at bar i from the last two confirmed swing highs and lows. */
function structureAt(x: ChartContext, i: number): "up" | "down" | "mixed" | null {
  const hs = x.highs.filter((p) => p.confirmedAt <= i).slice(-2);
  const ls = x.lows.filter((p) => p.confirmedAt <= i).slice(-2);
  if (hs.length < 2 || ls.length < 2) return null;
  const hh = hs[1].price > hs[0].price;
  const hl = ls[1].price > ls[0].price;
  if (hh && hl) return "up";
  if (!hh && !hl) return "down";
  return "mixed";
}

/**
 * The regime series of one chart. `x` must be the LONG context (real bars). Bars up to `closed − 1`
 * are evaluated (the forming bar is never read).
 */
export function regimeSeries(x: ChartContext, closed = x.b.length - 1): RegimeSeries {
  const c = REGIME_CONFIG;
  const n = x.b.length;
  const s: RegimeSeries = {
    regime: new Array(n).fill("unclear"),
    raw: new Array(n).fill("unclear"),
    dir: new Array(n).fill(0),
    held: new Array(n).fill(0),
    adx: x.adx,
    slope: new Array(n).fill(NaN),
    atrRatio: new Array(n).fill(NaN),
    bwPct: new Array(n).fill(NaN),
    structure: new Array(n).fill(null),
  };
  let current: Regime = "unclear";
  let currentDir = 0;
  let held = 0;
  /** The raw regime waiting for confirmation, as a key ("trending:1", "ranging", ...). */
  let pendingKey: string | null = null;
  let pendingCount = 0;
  let hvUntil = -1;

  for (let i = 0; i < Math.min(n, closed); i++) {
    const atr = x.atr[i];
    const prevAtr = i > 0 ? x.atr[i - 1] : NaN;
    const slope = i >= c.slopeBars && atr > 0 ? (x.ema50[i] - x.ema50[i - c.slopeBars]) / c.slopeBars / atr : NaN;
    const median = rollingMedian(x.atr, i, c.window);
    const atrRatio = median > 0 ? atr / median : NaN;
    const bwPct = percentileRank(x.bandwidth, i, c.window);
    const structure = structureAt(x, i);
    s.slope[i] = slope;
    s.atrRatio[i] = atrRatio;
    s.bwPct[i] = bwPct;
    s.structure[i] = structure;

    let raw: Regime = "unclear";
    let rawDir = 0;
    const adx = x.adx[i];
    const ready = Number.isFinite(adx) && Number.isFinite(slope) && Number.isFinite(atrRatio);
    if (ready) {
      const shock = prevAtr > 0 && barRange(x.b[i]) >= c.shockBarAtr * prevAtr;
      const dir = slope > 0 ? 1 : slope < 0 ? -1 : 0;
      const adxFloor = current === "trending" && currentDir === dir ? c.trendAdxExit : c.trendAdxEnter;
      const diAgrees = dir > 0 ? x.plusDi[i] > x.minusDi[i] : x.minusDi[i] > x.plusDi[i];
      const sideOk = dir > 0 ? x.b[i].close > x.ema50[i] : x.b[i].close < x.ema50[i];
      const structOk = structure === null || structure === "mixed" || structure === (dir > 0 ? "up" : "down");
      let squeezed = false;
      for (let k = Math.max(0, i - c.compressionLookback); k <= i; k++) if (s.bwPct[k] <= c.compressionPct) squeezed = true;
      let hi = -Infinity;
      let lo = Infinity;
      for (let k = Math.max(0, i - c.donchianBars); k < i; k++) {
        hi = Math.max(hi, x.b[k].high);
        lo = Math.min(lo, x.b[k].low);
      }
      const leftRange = i >= c.donchianBars && (x.b[i].close > hi || x.b[i].close < lo);

      if (atrRatio >= c.highVolAtrRatio || shock) raw = "high-volatility";
      else if (dir !== 0 && adx >= adxFloor && Math.abs(slope) >= c.minTrendSlopeAtr && diAgrees && sideOk && structOk) {
        raw = "trending";
        rawDir = dir;
      } else if (squeezed && (atrRatio >= c.expansionAtrRatio || leftRange)) raw = "breakout";
      else if (adx < c.rangeAdxMax && Math.abs(slope) <= c.maxRangeSlopeAtr && atrRatio <= c.maxRangeAtrRatio) raw = "ranging";
    }
    s.raw[i] = raw;

    const rawKey = raw === "trending" ? `trending:${rawDir}` : raw;
    const currentKey = current === "trending" ? `trending:${currentDir}` : current;
    if (raw === "high-volatility") {
      // Risk first: at once, and it holds for a few bars after the last shock.
      if (current !== "high-volatility") held = 0;
      current = "high-volatility";
      currentDir = 0;
      hvUntil = i + c.highVolHoldBars;
      pendingKey = null;
      pendingCount = 0;
    } else if (rawKey === currentKey) {
      pendingKey = null;
      pendingCount = 0;
    } else if (!(current === "high-volatility" && i < hvUntil)) {
      if (pendingKey === rawKey) pendingCount++;
      else {
        pendingKey = rawKey;
        pendingCount = 1;
      }
      if (pendingCount >= c.confirmBars) {
        current = raw;
        currentDir = rawDir;
        held = 0;
        pendingKey = null;
        pendingCount = 0;
      }
    }
    held++;
    s.regime[i] = current;
    s.dir[i] = current === "trending" ? currentDir : 0;
    s.held[i] = held;
  }
  return s;
}

const r1 = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

/** The dashboard's reading of a chart at bar i (normally the last closed bar). */
export function readingAt(tf: ChartTimeframe, s: RegimeSeries, i: number): RegimeReading {
  if (i < 0) {
    return { tf, regime: "unclear", raw: "unclear", heldBars: 0, adx: null, emaSlopeAtr: null, atrRatio: null, bandwidthPct: null, structure: null, reasons: ["Not enough closed bars."], data: false };
  }
  const regime = s.regime[i];
  const adx = s.adx[i];
  const reasons: string[] = [];
  if (Number.isFinite(adx)) reasons.push(`ADX ${adx.toFixed(1)}`);
  if (Number.isFinite(s.slope[i])) reasons.push(`50-EMA slope ${s.slope[i] >= 0 ? "+" : ""}${s.slope[i].toFixed(3)} ATR/bar`);
  if (Number.isFinite(s.atrRatio[i])) reasons.push(`ATR ${s.atrRatio[i].toFixed(2)}× its median`);
  if (Number.isFinite(s.bwPct[i])) reasons.push(`band width at the ${Math.round(s.bwPct[i])}th percentile`);
  if (s.structure[i]) reasons.push(`swing structure ${s.structure[i]}`);
  if (s.raw[i] !== regime) reasons.push(`raw reading "${s.raw[i]}" not confirmed yet`);
  return {
    tf,
    regime,
    raw: s.raw[i],
    heldBars: s.held[i],
    adx: r1(adx),
    emaSlopeAtr: Number.isFinite(s.slope[i]) ? Math.round(s.slope[i] * 1000) / 1000 : null,
    atrRatio: r1(s.atrRatio[i]),
    bandwidthPct: Number.isFinite(s.bwPct[i]) ? Math.round(s.bwPct[i]) : null,
    structure: s.structure[i],
    reasons,
    data: true,
  };
}
