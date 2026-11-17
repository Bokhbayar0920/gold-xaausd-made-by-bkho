/**
 * Market regime detector. For every closed bar of a chart it answers: TRENDING, RANGING,
 * BREAKOUT, REVERSAL / TRANSITION, HIGH VOLATILITY or UNCLEAR, using only that bar and the bars
 * before it. No single indicator decides: each regime is a checklist of independent readings.
 *
 * Readings (all causal):
 *   ADX(14), its slope and the DI leader   Lien ch. 8, Murphy ch. 15: above 25 and rising = trend; under 20 = range
 *   50-EMA and 20-SMA slopes (ATR/bar)     Murphy ch. 9: the moving averages' direction is the trend's direction
 *   20-EMA vs 50-EMA                       Murphy ch. 9: the faster average on the trend's side; compression = a pause
 *   ATR(14) ÷ its 100-bar median           Murphy ch. 15 / Wilder: volatility relative to its own normal
 *   Bollinger bandwidth percentile         Murphy ch. 9: narrow bands precede a new move (the "squeeze")
 *   Swing structure (confirmed swings)     Murphy ch. 4 (Dow): higher highs and higher lows = uptrend
 *   Structure break                        Murphy ch. 4 / Brooks: a close beyond the last confirmed swing
 *                                          against the trend is the first sign of a reversal
 *   Range containment                      Brooks (trading ranges): closes keep crossing the middle, the
 *                                          channel stays a few ATR wide
 *   RSI divergence at the last swing       Murphy ch. 10
 *   Bar range vs ATR, 20-bar range breaks  shock bars; Donchian breakout (Murphy ch. 9, the 4-week rule)
 *
 * Raw regime, first match wins (thresholds: config.ts REGIME_CONFIG):
 *   1. HIGH VOLATILITY  ATR ratio ≥ 1.8, or the bar's range ≥ 3 ATR (a shock).
 *   2. REVERSAL         a trend (confirmed within the last 10 bars) is broken: within the last 3 bars a
 *                       close went beyond its last confirmed swing (below the swing low of an uptrend),
 *                       AND at least 2 of 4: the 20-EMA crossed or squeezed against it, the DI leader
 *                       flipped, the 20-SMA turned, an RSI divergence at the last swing. Direction =
 *                       the new one. It lasts up to 8 bars unless price closes back beyond the broken
 *                       swing (the reversal failed).
 *   3. TRENDING         core: the 50-EMA sloping ≥ 0.03 ATR/bar with the close on its side, ADX ≥ 20
 *                       (≥ 17 while already trending that way: hysteresis), structure not the other way;
 *                       AND at least 4 of 6: ADX ≥ 25 (≥ 20 while trending), the DI leader agrees, the
 *                       20-SMA slopes the same way, swing structure agrees (HH+HL / LH+LL), the 20-EMA
 *                       on the trend's side of the 50-EMA, ADX rising over 3 bars.
 *   4. BREAKOUT         the bands were squeezed (lowest 20% of their 100-bar width) in the last 12 bars,
 *                       and now ATR expands (ratio ≥ 1.2), the close leaves the last 20 bars' range, or
 *                       closes beyond the last confirmed swing. Direction = the exit's.
 *   5. RANGING          hard limits: ADX < 25, |50-EMA slope| ≤ 0.05 ATR/bar, ATR ratio ≤ 1.15; AND at
 *                       least 3 of 6: ADX < 20, |slope| ≤ 0.03, closes crossed the 20-SMA ≥ 3 times in
 *                       30 bars, the 30-bar channel 2.5–12 ATR wide, swing structure mixed, bandwidth
 *                       at or under its median.
 *   6. UNCLEAR          anything else.
 * Confirmed regime: a new raw regime replaces the current one only after it held for 2 consecutive
 * closed bars, except HIGH VOLATILITY, which applies at once (risk first) and lasts at least 3 bars.
 * Confidence: how many of the confirmed regime's own readings agree on the bar (a count, not a
 * probability), whether it has held 3+ bars and whether the raw reading still agrees.
 */
import type { ChartTimeframe } from "../../candles";
import { REGIME_CONFIG } from "./config";
import { barRange, percentileRank, rollingMedian, type ChartContext, type Pivot } from "./context";
import type { Regime, RegimeReading } from "./types";

export interface RegimeSeries {
  /** Confirmed regime per bar (what routing uses). */
  regime: Regime[];
  /** The raw rules' answer per bar. */
  raw: Regime[];
  /** The confirmed regime's direction (1 up, −1 down) when it has one, else 0. */
  dir: number[];
  /** Bars the confirmed regime has held at bar i. */
  held: number[];
  adx: number[];
  slope: number[];
  atrRatio: number[];
  bwPct: number[];
  structure: ("up" | "down" | "mixed" | null)[];
  /** The confirmed regime's own checklist on bar i: readings met / total, and the items. */
  met: number[];
  total: number[];
  items: { text: string; ok: boolean }[][];
}

const EMPTY_ITEMS: { text: string; ok: boolean }[] = [];

/** Confirmed swings, consumed in order as bars close (pivots are sorted by confirmedAt). */
class SwingCursor {
  private k = 0;
  readonly seen: Pivot[] = [];
  private readonly list: Pivot[];
  constructor(list: Pivot[]) {
    this.list = list;
  }
  advance(i: number): void {
    while (this.k < this.list.length && this.list[this.k].confirmedAt <= i) this.seen.push(this.list[this.k++]);
  }
  last(n = 1): Pivot | undefined {
    return this.seen[this.seen.length - n];
  }
  /** The last swing already confirmed at bar k (k at most a few bars back from the cursor). */
  lastAt(k: number): Pivot | undefined {
    for (let j = this.seen.length - 1; j >= 0; j--) if (this.seen[j].confirmedAt <= k) return this.seen[j];
    return undefined;
  }
}

function structureOf(hs: SwingCursor, ls: SwingCursor): "up" | "down" | "mixed" | null {
  const h1 = hs.last(2);
  const h2 = hs.last(1);
  const l1 = ls.last(2);
  const l2 = ls.last(1);
  if (!h1 || !h2 || !l1 || !l2) return null;
  const hh = h2.price > h1.price;
  const hl = l2.price > l1.price;
  if (hh && hl) return "up";
  if (!hh && !hl) return "down";
  return "mixed";
}

const count = (xs: { ok: boolean }[]) => xs.filter((x) => x.ok).length;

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
    met: new Array(n).fill(0),
    total: new Array(n).fill(0),
    items: new Array(n).fill(EMPTY_ITEMS),
  };
  const highs = new SwingCursor(x.highs);
  const lows = new SwingCursor(x.lows);
  let current: Regime = "unclear";
  let currentDir = 0;
  let held = 0;
  /** The raw regime waiting for confirmation, as a key ("trending:1", "ranging", ...). */
  let pendingKey: string | null = null;
  let pendingCount = 0;
  let hvUntil = -1;
  /** The last bar the confirmed regime was trending, and its direction (for reversals). */
  let lastTrendBar = -Infinity;
  let lastTrendDir = 0;
  /** An active reversal: its new direction, the swing price it broke, the bar it started. */
  let rev: { dir: number; level: number; start: number; items: { text: string; ok: boolean }[] } | null = null;
  /** Bars since the close last crossed the 20-SMA, as a list of crossing bars (for containment). */
  const crosses: number[] = [];

  for (let i = 0; i < Math.min(n, closed); i++) {
    highs.advance(i);
    lows.advance(i);
    const bar = x.b[i];
    const atr = x.atr[i];
    const prevAtr = i > 0 ? x.atr[i - 1] : NaN;
    const slope = i >= c.slopeBars && atr > 0 ? (x.ema50[i] - x.ema50[i - c.slopeBars]) / c.slopeBars / atr : NaN;
    const smaSlope = i >= c.slopeBars && atr > 0 ? (x.sma20[i] - x.sma20[i - c.slopeBars]) / c.slopeBars / atr : NaN;
    const median = rollingMedian(x.atr, i, c.window);
    const atrRatio = median > 0 ? atr / median : NaN;
    const bwPct = percentileRank(x.bandwidth, i, c.window);
    const structure = structureOf(highs, lows);
    s.slope[i] = slope;
    s.atrRatio[i] = atrRatio;
    s.bwPct[i] = bwPct;
    s.structure[i] = structure;
    if (i > 0 && Number.isFinite(x.sma20[i]) && Number.isFinite(x.sma20[i - 1])) {
      if ((x.b[i - 1].close - x.sma20[i - 1]) * (bar.close - x.sma20[i]) < 0) crosses.push(i);
    }
    while (crosses.length && crosses[0] <= i - c.rangeBars) crosses.shift();

    let raw: Regime = "unclear";
    let rawDir = 0;
    let rawItems: { text: string; ok: boolean }[] = EMPTY_ITEMS;
    const adx = x.adx[i];
    const ready = Number.isFinite(adx) && Number.isFinite(slope) && Number.isFinite(atrRatio) && Number.isFinite(smaSlope);
    // Every regime's checklist on this bar (also used for the confirmed regime's confidence).
    const lists: Partial<Record<Regime, { text: string; ok: boolean }[]>> = {};
    if (ready) {
      const shock = prevAtr > 0 && barRange(bar) >= c.shockBarAtr * prevAtr;
      const lastHigh = highs.last();
      const lastLow = lows.last();
      const brokeUp = !!lastHigh && bar.close > lastHigh.price && (i === 0 || x.b[i - 1].close <= lastHigh.price);
      const brokeDown = !!lastLow && bar.close < lastLow.price && (i === 0 || x.b[i - 1].close >= lastLow.price);

      // 1. High volatility.
      lists["high-volatility"] = [
        { text: `ATR ${atrRatio.toFixed(2)}× its median (≥ ${c.highVolAtrRatio})`, ok: atrRatio >= c.highVolAtrRatio },
        { text: `shock bar (range ≥ ${c.shockBarAtr} ATR)`, ok: shock },
      ];
      const hv = atrRatio >= c.highVolAtrRatio || shock;

      // 2. Reversal of a recent trend.
      let reversal = false;
      if (rev && i - rev.start < c.reversalHoldBars) {
        const failed = rev.dir < 0 ? bar.close > rev.level : bar.close < rev.level;
        if (!failed) reversal = true;
        else rev = null;
      } else rev = null;
      const recentTrend = i - lastTrendBar <= c.reversalTrendLookback ? lastTrendDir : 0;
      if (!reversal && recentTrend !== 0) {
        // A close beyond the last confirmed swing against the trend, within the last few bars.
        let breakBar = -1;
        let level = NaN;
        for (let k = i; k > i - c.reversalBreakBars && k >= 1; k--) {
          const swing = recentTrend > 0 ? lows.lastAt(k) : highs.lastAt(k);
          if (!swing) continue;
          const beyond = recentTrend > 0 ? x.b[k].close < swing.price : x.b[k].close > swing.price;
          if (beyond) {
            breakBar = k;
            level = swing.price;
            break;
          }
        }
        if (breakBar >= 0) {
          const d = -recentTrend;
          const crossed = d > 0 ? x.ema20[i] - x.ema50[i] > -c.emaCompressionAtr * atr : x.ema20[i] - x.ema50[i] < c.emaCompressionAtr * atr;
          const diFlip = d > 0 ? x.plusDi[i] > x.minusDi[i] : x.minusDi[i] > x.plusDi[i];
          const smaTurn = d > 0 ? smaSlope > 0 : smaSlope < 0;
          // Divergence at the trend's last swing: a new extreme with weaker RSI.
          const ext = recentTrend > 0 ? highs : lows;
          const e1 = ext.last(2);
          const e2 = ext.last(1);
          const divergence =
            !!e1 && !!e2 && (recentTrend > 0 ? e2.price > e1.price && x.rsi[e2.index] < x.rsi[e1.index] : e2.price < e1.price && x.rsi[e2.index] > x.rsi[e1.index]);
          const items = [
            { text: `20-EMA ${d > 0 ? "crossed up / squeezed onto" : "crossed down / squeezed onto"} the 50-EMA`, ok: crossed },
            { text: `DI leader flipped ${d > 0 ? "up" : "down"}`, ok: diFlip },
            { text: `20-SMA turned ${d > 0 ? "up" : "down"}`, ok: smaTurn },
            { text: "RSI divergence at the trend's last swing", ok: divergence },
          ];
          if (count(items) >= c.reversalEvidenceMin) {
            reversal = true;
            lists.reversal = [{ text: `close beyond the last confirmed swing (${level.toFixed(2)}) against the ${recentTrend > 0 ? "up" : "down"}trend`, ok: true }, ...items];
            rev = { dir: d, level, start: i, items: lists.reversal };
          }
        }
      }
      // A reversal still holding: the evidence it was found on, and that the break holds.
      if (reversal && !lists.reversal) lists.reversal = rev!.items.map((it, k) => (k === 0 ? { text: `${it.text}; still holding`, ok: true } : it));

      // 3. Trend.
      const dir = slope > 0 ? 1 : slope < 0 ? -1 : 0;
      const trendingNow = current === "trending" && currentDir === dir;
      const sideOk = dir > 0 ? bar.close > x.ema50[i] : bar.close < x.ema50[i];
      const structOk = structure === null || structure === "mixed" || structure === (dir > 0 ? "up" : "down");
      const adxHard = trendingNow ? c.trendHoldMinAdx : c.trendMinAdx;
      const adxEvidence = trendingNow ? c.trendAdxExit : c.trendAdxEnter;
      const trendItems = [
        { text: `ADX ${adx.toFixed(1)} (≥ ${adxEvidence})`, ok: adx >= adxEvidence },
        { text: `DI leader ${dir > 0 ? "+DI" : "−DI"}`, ok: dir > 0 ? x.plusDi[i] > x.minusDi[i] : x.minusDi[i] > x.plusDi[i] },
        { text: "20-SMA sloping the same way", ok: dir > 0 ? smaSlope > 0 : smaSlope < 0 },
        { text: `swing structure ${dir > 0 ? "higher highs and lows" : "lower highs and lows"}`, ok: structure === (dir > 0 ? "up" : "down") },
        { text: `20-EMA ${dir > 0 ? "above" : "below"} the 50-EMA`, ok: dir > 0 ? x.ema20[i] > x.ema50[i] : x.ema20[i] < x.ema50[i] },
        { text: "ADX rising over 3 bars", ok: i >= 3 && adx > x.adx[i - 3] },
      ];
      const trendCore = dir !== 0 && Math.abs(slope) >= c.minTrendSlopeAtr && sideOk && structOk && adx >= adxHard;
      lists.trending = [{ text: `50-EMA slope ${slope >= 0 ? "+" : ""}${slope.toFixed(3)} ATR/bar, close on its side`, ok: trendCore }, ...trendItems];
      const trending = trendCore && count(trendItems) >= c.trendEvidenceMin;

      // 4. Breakout from a squeeze.
      let squeezed = false;
      for (let k = Math.max(0, i - c.compressionLookback); k <= i; k++) if (s.bwPct[k] <= c.compressionPct) squeezed = true;
      let hi = -Infinity;
      let lo = Infinity;
      for (let k = Math.max(0, i - c.donchianBars); k < i; k++) {
        hi = Math.max(hi, x.b[k].high);
        lo = Math.min(lo, x.b[k].low);
      }
      const leftUp = i >= c.donchianBars && bar.close > hi;
      const leftDown = i >= c.donchianBars && bar.close < lo;
      const breakItems = [
        { text: `bands squeezed (bottom ${c.compressionPct}%) within ${c.compressionLookback} bars`, ok: squeezed },
        { text: `ATR expanding (${atrRatio.toFixed(2)}× ≥ ${c.expansionAtrRatio})`, ok: atrRatio >= c.expansionAtrRatio },
        { text: `close beyond the ${c.donchianBars}-bar range`, ok: leftUp || leftDown },
        { text: "close beyond the last confirmed swing", ok: brokeUp || brokeDown },
      ];
      lists.breakout = breakItems;
      const breakout = squeezed && (atrRatio >= c.expansionAtrRatio || leftUp || leftDown || brokeUp || brokeDown);
      const breakDir = leftUp || brokeUp ? 1 : leftDown || brokeDown ? -1 : 0;

      // 5. Range.
      let chHi = -Infinity;
      let chLo = Infinity;
      for (let k = Math.max(0, i - c.rangeBars + 1); k <= i; k++) {
        chHi = Math.max(chHi, x.b[k].high);
        chLo = Math.min(chLo, x.b[k].low);
      }
      const widthAtr = atr > 0 ? (chHi - chLo) / atr : NaN;
      const rangeHard = adx < c.rangeMaxAdxHard && Math.abs(slope) <= c.rangeMaxSlopeHard && atrRatio <= c.maxRangeAtrRatio;
      const rangeItems = [
        { text: `ADX ${adx.toFixed(1)} (< ${c.rangeAdxMax})`, ok: adx < c.rangeAdxMax },
        { text: `flat 50-EMA (|slope| ≤ ${c.maxRangeSlopeAtr})`, ok: Math.abs(slope) <= c.maxRangeSlopeAtr },
        { text: `closes crossed the 20-SMA ${crosses.length}× in ${c.rangeBars} bars (≥ ${c.rangeMinCrosses})`, ok: crosses.length >= c.rangeMinCrosses },
        { text: `${c.rangeBars}-bar channel ${Number.isFinite(widthAtr) ? widthAtr.toFixed(1) : "?"} ATR wide (${c.rangeMinWidthAtr}–${c.rangeMaxWidthAtr})`, ok: widthAtr >= c.rangeMinWidthAtr && widthAtr <= c.rangeMaxWidthAtr },
        { text: "swing structure mixed", ok: structure === "mixed" },
        { text: "band width at or under its median", ok: bwPct <= 50 },
      ];
      lists.ranging = [{ text: `no trend force (ADX < ${c.rangeMaxAdxHard}, |slope| ≤ ${c.rangeMaxSlopeHard}, ATR ≤ ${c.maxRangeAtrRatio}× median)`, ok: rangeHard }, ...rangeItems];
      const ranging = rangeHard && count(rangeItems) >= c.rangeEvidenceMin;

      if (hv) raw = "high-volatility";
      else if (reversal) {
        raw = "reversal";
        rawDir = rev!.dir;
      } else if (trending) {
        raw = "trending";
        rawDir = dir;
      } else if (breakout) {
        raw = "breakout";
        rawDir = breakDir;
      } else if (ranging) raw = "ranging";
      rawItems = lists[raw] ?? EMPTY_ITEMS;
    }
    s.raw[i] = raw;

    const keyOf = (r: Regime, d: number) => (r === "trending" || r === "reversal" ? `${r}:${d}` : r);
    const rawKey = keyOf(raw, rawDir);
    const currentKey = keyOf(current, currentDir);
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
      if (raw === "breakout") currentDir = rawDir || currentDir;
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
    if (current === "trending") {
      lastTrendBar = i;
      lastTrendDir = currentDir;
    }
    s.regime[i] = current;
    s.dir[i] = current === "trending" || current === "reversal" || current === "breakout" ? currentDir : 0;
    s.held[i] = held;
    const mine = current === raw ? rawItems : (lists[current] ?? EMPTY_ITEMS);
    s.items[i] = mine;
    s.met[i] = count(mine);
    s.total[i] = mine.length;
  }
  return s;
}

const r1 = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

/** Confidence of the confirmed regime at bar i: a count of agreeing readings, not a probability. */
export function confidenceAt(s: RegimeSeries, i: number): RegimeReading["confidence"] {
  const met = s.met[i] ?? 0;
  const total = s.total[i] ?? 0;
  const items = s.items[i] ?? EMPTY_ITEMS;
  if (s.regime[i] === "unclear" || total === 0) return { level: "low", met, total, items };
  const share = met / total;
  const level = share >= REGIME_CONFIG.highConfidenceShare && s.held[i] >= REGIME_CONFIG.highConfidenceHeld && s.raw[i] === s.regime[i] ? "high" : share >= 0.5 ? "medium" : "low";
  return { level, met, total, items };
}

/** The dashboard's reading of a chart at bar i (normally the last closed bar). */
export function readingAt(tf: ChartTimeframe, s: RegimeSeries, i: number): RegimeReading {
  if (i < 0 || i >= s.regime.length) {
    return {
      tf,
      regime: "unclear",
      raw: "unclear",
      heldBars: 0,
      adx: null,
      emaSlopeAtr: null,
      atrRatio: null,
      bandwidthPct: null,
      structure: null,
      dir: 0,
      confidence: { level: "low", met: 0, total: 0, items: [] },
      reasons: ["Not enough closed bars."],
      data: false,
    };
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
    dir: s.dir[i],
    confidence: confidenceAt(s, i),
    reasons,
    data: true,
  };
}
