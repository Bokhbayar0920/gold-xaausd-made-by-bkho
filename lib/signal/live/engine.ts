/**
 * Live setup engine: deterministic, pure (candles in, one answer per chart out). Rules and sources
 * are in docs/STRATEGY_RULES.md; the numbers are in rules.ts.
 *
 * For each execution chart:
 *   1. Bias: the higher chart (rules.ts BIAS_TIMEFRAME) must trend: ADX(14) >= 20, 20 EMA beyond the
 *      50 EMA, close beyond the 50 EMA, and its swing structure not pointing the other way. Otherwise
 *      the chart waits (sideways / choppy). Only that direction is traded.
 *   2. Triggers, on CLOSED bars only (the forming bar never triggers, so nothing repaints):
 *        trend-pullback        a 30-70% retracement of the last impulse that tested the 20 EMA, then a
 *                              close above the prior bar's high and the 20 EMA;
 *        compression-breakout  the last 10 bars spanned at most 2.5 ATR, then a close beyond that box;
 *        liquidity-sweep       a bar ran the stops below the recent 25-bar low and price closed back
 *                              above it (the false-breakout shape, in the trend's direction).
 *   3. Levels: entry = trigger close + spread; stop = structure - (spread + the larger of 0.1 ATR and
 *      20% of the average day range, Donnelly ch. 12); target = the larger of 2R and the structure's
 *      measured objective. Reward must be >= 2x risk (spread in), the
 *      stop 0.5-4 ATR, and the spread at most 20% of the risk and 0.5 ATR.
 *   4. Lock: once triggered, a setup's levels never change. It ends when price touches the stop or
 *      target, or a bar closes beyond the invalidation level. One setup per chart at a time. After a
 *      stop-out the same side waits 4 hours (Donnelly ch. 12).
 * Shorts are longs on the mirrored series (ta.ts mirror), so both sides follow identical rules.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import { releaseWindowAt } from "../calendar";
import { dmi, ema, mirror } from "../setups/ta";
import { buildExplain, type RawGeo } from "./explain";
import { BIAS_TIMEFRAME, LIVE_RULES as R } from "./rules";
import type { KeyLevel, LiveSetup, LiveSetupState, LiveSetupType, MtfAlignment, Trend } from "./types";

export type Side = "long" | "short";

export interface Series {
  b: Candle[];
  ema20: number[];
  ema50: number[];
  adx: number[];
  atr: number[];
}

export const series = (b: Candle[]): Series => {
  const closes = b.map((c) => c.close);
  const d = dmi(b);
  return { b, ema20: ema(closes, R.fastEma), ema50: ema(closes, R.slowEma), adx: d.adx, atr: d.atr };
};

export const round2 = (n: number) => Math.round(n * 100) / 100;
export const maxHigh = (b: Candle[], from: number, to: number) => {
  let m = -Infinity;
  for (let k = Math.max(0, from); k <= to; k++) m = Math.max(m, b[k].high);
  return m;
};
export const minLow = (b: Candle[], from: number, to: number) => {
  let m = Infinity;
  for (let k = Math.max(0, from); k <= to; k++) m = Math.min(m, b[k].low);
  return m;
};
/** Index of the lowest low in [from, to] (the first one on a tie). Only for the chart overlay's geometry. */
const argMinLow = (b: Candle[], from: number, to: number) => {
  let at = Math.max(0, from);
  for (let k = at; k <= to; k++) if (b[k].low < b[at].low) at = k;
  return at;
};

/** Swing structure from 2-bar pivots in [from, to]: the last two highs and lows (Murphy ch. 4). */
function structure(b: Candle[], from: number, to: number): Trend {
  const highs: number[] = [];
  const lows: number[] = [];
  for (let k = Math.max(2, from); k <= to - 2; k++) {
    if (b[k].high > Math.max(b[k - 1].high, b[k - 2].high, b[k + 1].high, b[k + 2].high)) highs.push(b[k].high);
    if (b[k].low < Math.min(b[k - 1].low, b[k - 2].low, b[k + 1].low, b[k + 2].low)) lows.push(b[k].low);
  }
  if (highs.length < 2 || lows.length < 2) return "none";
  const [h1, h2] = highs.slice(-2);
  const [l1, l2] = lows.slice(-2);
  if (h2 > h1 && l2 > l1) return "up";
  if (h2 < h1 && l2 < l1) return "down";
  return "none";
}

/** Index of the last bar of `b` closed by `closeSec` (-1: none). */
export function lastClosed(b: Candle[], period: number, closeSec: number): number {
  for (let k = b.length - 1; k >= 0; k--) if (b[k].time + period <= closeSec) return k;
  return -1;
}

/** Trend by the EMA rule on side-space bars at index j: "up" here means "toward this side". */
export function emaTrendUp(s: Series, j: number): boolean {
  return j >= 0 && s.ema20[j] > s.ema50[j] && s.b[j].close > s.ema50[j];
}

export interface Bias {
  up: boolean;
  adx: number | null;
  structure: Trend;
}

/** The bias chart's answer at its closed bar `j` (the index form of `biasAt`, for a whole-history replay). */
export function biasAtIndex(h: Series, j: number): Bias {
  if (j < R.slowEma) return { up: false, adx: null, structure: "none" };
  const adx = Number.isFinite(h.adx[j]) ? h.adx[j] : null;
  const st = structure(h.b, j - 60, j);
  return { up: adx !== null && adx >= R.minHtfAdx && emaTrendUp(h, j) && st !== "down", adx, structure: st };
}

export function biasAt(h: Series, period: number, closeSec: number): Bias {
  return biasAtIndex(h, lastClosed(h.b, period, closeSec));
}

export interface Raw {
  type: LiveSetupType;
  /** Structure the stop hides behind; a close below it invalidates the setup. */
  anchor: number;
  /** The structure's own objective (null: none beyond 2R). */
  objective: number | null;
  levels: KeyLevel[];
  why: string;
  /** What the chart overlay draws (bar indexes, side-space prices). Informational: never read by the rules. */
  geo?: RawGeo;
}

const fmt = (v: number) => Math.abs(v).toFixed(2);
/** Detector text is written for a long with {high}/{low}/{above}/{under} slots; a short swaps them. */
export const words = (t: string, side: Side) =>
  t.replace(/\{(high|low|above|under)\}/g, (_, w: string) =>
    side === "long" ? w : ({ high: "low", low: "high", above: "below", under: "above" } as Record<string, string>)[w]);

function trendPullback(s: Series, i: number): Raw | null {
  const { b, ema20, atr } = s;
  // The impulse top: the highest high of [i-20, i-2]; the pullback runs from it to bar i-1.
  let h = i - 2;
  for (let k = i - 20; k < i - 1; k++) if (k >= 0 && b[k].high >= b[h].high) h = k;
  if (h >= i - 1 || h < 20) return null;
  const top = b[h].high;
  const base = minLow(b, h - 20, h);
  const low = minLow(b, h + 1, i - 1);
  const depth = (top - low) / (top - base);
  if (!(depth >= R.minRetrace && depth <= R.maxRetrace)) return null;
  // The pullback tested value: its low came within 0.25 ATR of the 20 EMA (or through it).
  let touched = false;
  for (let k = h + 1; k < i; k++) if (b[k].low <= ema20[k] + R.emaTouchAtr * atr[k]) touched = true;
  if (!touched) return null;
  // Confirmation: a bullish close above the prior bar's high and the 20 EMA.
  if (!(b[i].close > b[i].open && b[i].close > b[i - 1].high && b[i].close > ema20[i])) return null;
  return {
    type: "trend-pullback",
    anchor: low,
    objective: top, // retest of the impulse high (Murphy: a minimum objective); usually inside 2R, so 2R applies
    levels: [
      { label: "impulse {high}", price: top },
      { label: "pullback {low}", price: low },
      { label: "20 EMA", price: ema20[i] },
    ],
    why: `${Math.round(depth * 100)}% pullback from ${fmt(top)} to ${fmt(low)} tested the 20 EMA; close ${fmt(b[i].close)} cleared the prior bar's {high}`,
    geo: {
      shapes: [{ role: "pullback-leg", points: [{ i: argMinLow(b, h - 20, h), price: base }, { i: h, price: top }, { i: argMinLow(b, h + 1, i - 1), price: low }] }],
      marks: [{ kind: "impulse-high", i: h, price: top }, { kind: "pullback-low", i: argMinLow(b, h + 1, i - 1), price: low }],
      pullbackPct: Math.round(depth * 100),
    },
  };
}

function compressionBreakout(s: Series, i: number): Raw | null {
  const { b, atr } = s;
  const from = i - R.boxBars;
  const before = atr[from - 1];
  if (from < 1 || !(before > 0)) return null;
  const hi = maxHigh(b, from, i - 1);
  const lo = minLow(b, from, i - 1);
  if (!(hi - lo <= R.maxBoxAtr * before)) return null;
  if (!(b[i].close > hi && b[i].close > b[i].open)) return null;
  return {
    type: "compression-breakout",
    anchor: lo,
    objective: hi + (hi - lo),
    levels: [
      { label: "box {high}", price: hi },
      { label: "box {low}", price: lo },
    ],
    why: `${R.boxBars}-bar box ${fmt(lo)}-${fmt(hi)} (${((hi - lo) / before).toFixed(1)} ATR) broke with a close at ${fmt(b[i].close)}`,
    geo: {
      shapes: [
        { role: "box-high", points: [{ i: from, price: hi }, { i, price: hi }] },
        { role: "box-low", points: [{ i: from, price: lo }, { i, price: lo }] },
      ],
      marks: [],
      boxAtr: Math.round(((hi - lo) / before) * 10) / 10,
    },
  };
}

function liquiditySweep(s: Series, i: number): Raw | null {
  const { b, atr } = s;
  const level = minLow(b, i - R.sweepLookback, i - R.sweepRecentBars - 1);
  if (!Number.isFinite(level)) return null;
  const sweepLow = minLow(b, i - R.sweepRecentBars + 1, i);
  if (!(sweepLow < level) || level - sweepLow > 1.5 * atr[i]) return null;
  // First close back above the level since the sweep, bullish.
  for (let k = i - R.sweepRecentBars + 1; k < i; k++) if (b[k].low < level && b[k].close > level) return null;
  if (!(b[i].close > level && b[i].close > b[i].open)) return null;
  const rangeHigh = maxHigh(b, i - R.sweepLookback, i - 1);
  return {
    type: "liquidity-sweep",
    anchor: sweepLow,
    objective: rangeHigh,
    levels: [
      { label: "swept {low}", price: level },
      { label: "sweep extreme", price: sweepLow },
      { label: "range {high}", price: rangeHigh },
    ],
    why: `stops {under} ${fmt(level)} were run to ${fmt(sweepLow)}; close back {above} it at ${fmt(b[i].close)}`,
    geo: {
      shapes: [{ role: "swept-level", points: [{ i: Math.max(0, i - R.sweepLookback), price: level }, { i, price: level }] }],
      marks: [{ kind: "sweep", i: argMinLow(b, i - R.sweepRecentBars + 1, i), price: sweepLow }],
    },
  };
}

export const DETECTORS = [liquiditySweep, trendPullback, compressionBreakout];

export interface Priced {
  fill: number;
  stop: number;
  target: number;
  rr: number;
}

/**
 * Average day range (ATR 14 of the 1D chart) as known at `closeSec`, from the last CLOSED daily bar, so
 * a locked setup's levels never move when a later day closes. null: fewer than R.minDayBars closed days.
 */
export function dayRangeFn(dayBars: Candle[] | undefined): (closeSec: number) => number | null {
  const period = TIMEFRAME_SECONDS["1D"];
  const atr = dayBars && dayBars.length > R.minDayBars ? dmi(dayBars).atr : [];
  return (closeSec) => {
    if (!dayBars) return null;
    const j = lastClosed(dayBars, period, closeSec);
    return j >= R.minDayBars && Number.isFinite(atr[j]) && atr[j] > 0 ? atr[j] : null;
  };
}

/**
 * Prices a trigger. The stop sits beyond the structure by the larger of 0.1 ATR (execution chart) and
 * 20% of the average day range (Donnelly ch. 12), plus the spread. `dayAtr` is that day range.
 */
export function price(raw: Raw, close: number, atr: number, spread: number, dayAtr: number): { ok: Priced } | { no: string } {
  const fill = close + spread;
  const stop = raw.anchor - (spread + Math.max(R.bufferAtr * atr, R.dayRangeBuffer * dayAtr));
  const risk = fill - stop;
  if (!(risk >= R.minRiskAtr * atr)) return { no: "stop tighter than 0.5 ATR" };
  if (risk > R.maxRiskAtr * atr) return { no: "stop wider than 4 ATR once the day-range buffer is added (chart too small for a safe stop)" };
  if (spread > R.maxSpreadRiskShare * risk) return { no: `spread ${spread.toFixed(2)} over 20% of the risk` };
  const target = Math.max(fill + R.minRewardToRisk * risk, raw.objective ?? -Infinity);
  const rr = (target - fill) / risk;
  return rr >= R.minRewardToRisk ? { ok: { fill, stop, target, rr } } : { no: "reward under 2x risk" };
}

/** Time guardrails: news window on charts up to 1H, quiet Asian hours on charts up to 15m. */
export function timeBlocked(tf: ChartTimeframe, closeSec: number): string | null {
  const p = TIMEFRAME_SECONDS[tf];
  if (p <= 3600 && releaseWindowAt(closeSec * 1000, R.newsBeforeMin, R.newsAfterMin)) return "high-impact release window";
  const h = new Date(closeSec * 1000).getUTCHours();
  if (p <= 900 && h >= R.quietSessionUtc[0] && h < R.quietSessionUtc[1]) return "quiet Asian session";
  return null;
}

export const ltfTrend = (s: { long: Series; short: Series }, j: number): Trend =>
  emaTrendUp(s.long, j) ? "up" : emaTrendUp(s.short, j) ? "down" : "none";

const waitAnswer = (tf: ChartTimeframe, mtf: MtfAlignment, reasoning: string[]): LiveSetup => ({
  id: null,
  tf,
  direction: "WAIT",
  setupType: null,
  confidence: 0,
  entry: null,
  stopLoss: null,
  takeProfit: null,
  rewardToRisk: null,
  invalidationLevel: null,
  keyLevels: [],
  mtfAlignment: mtf,
  triggeredAt: null,
  reasoning,
});

/** Everything the history walk needs for one execution chart (long and mirrored short series). */
interface Walk {
  tf: ChartTimeframe;
  bars: Candle[];
  ltf: { long: Series; short: Series };
  hs: { long: Series; short: Series };
  dayAt: (closeSec: number) => number | null;
  /** Bars [0, closed) are closed. */
  closed: number;
  spread: number;
}

interface Found {
  live: { side: Side; i: number; raw: Raw; p: Priced } | null;
  lastBlock: string;
  /** Per side: the last bar index still inside the cooling-off period after a stopped-out setup (-1: none). */
  coolUntil: Record<Side, number>;
}

/**
 * Walks the recent closed bars and returns the latest trigger that is still running (one setup at a time
 * per chart). A setup that ends at its stop (or a close beyond its structure) starts a cooling-off period
 * for that side (Donnelly ch. 12); one that ends at its target does not. Pure and stateless: it replays
 * the same window every time, so the answer never depends on when it is asked.
 */
function walk(w: Walk): Found {
  const { tf, bars, ltf, hs, dayAt, closed, spread } = w;
  const period = TIMEFRAME_SECONDS[tf];
  const hPeriod = TIMEFRAME_SECONDS[BIAS_TIMEFRAME[tf]];
  const atr = ltf.long.atr;
  const cool = cooldownBars(tf);
  const coolUntil: Record<Side, number> = { long: -1, short: -1 };
  let live: Found["live"] = null;
  let lastBlock = "";
  for (let i = Math.max(R.minBars, closed - R.lookbackBars); i < closed; i++) {
    const closeSec = bars[i].time + period;
    const block = timeBlocked(tf, closeSec);
    if (block) {
      lastBlock = block;
      continue;
    }
    if (spread > R.maxSpreadAtr * atr[i]) {
      lastBlock = `spread ${spread.toFixed(2)} above 0.5 ATR (${atr[i].toFixed(2)})`;
      continue;
    }
    const dayAtr = dayAt(closeSec);
    if (dayAtr === null) {
      lastBlock = "no closed daily history yet";
      continue;
    }
    for (const side of ["long", "short"] as Side[]) {
      if (i <= coolUntil[side]) {
        lastBlock = `cooling off ${R.cooldownHours}h after a stopped-out ${side === "long" ? "BUY" : "SELL"}`;
        continue;
      }
      const s = ltf[side];
      if (!biasAt(hs[side], hPeriod, closeSec).up) continue;
      for (const detect of DETECTORS) {
        const raw = detect(s, i);
        if (!raw) continue;
        const priced = price(raw, s.b[i].close, atr[i], spread, dayAtr);
        if ("no" in priced) {
          lastBlock = `${raw.type} skipped: ${priced.no}`;
          continue;
        }
        live = { side, i, raw, p: priced.ok };
        break;
      }
      if (live) break;
    }
    if (live) {
      // Follow it on every later bar (the forming one included): stop/target touch or a close beyond the structure ends it.
      const s = ltf[live.side];
      for (let k = live.i + 1; k < bars.length; k++) {
        const isClosed = k < closed;
        const stopped = s.b[k].low <= live.p.stop || (isClosed && s.b[k].close < live.raw.anchor);
        if (stopped || s.b[k].high >= live.p.target) {
          // A bar that touches both stop and target counts as stopped (the conservative reading).
          if (stopped) coolUntil[live.side] = k + cool;
          i = k; // resume scanning after it ended
          live = null;
          break;
        }
      }
      if (live) break;
    }
  }
  return { live, lastBlock, coolUntil };
}

/** Which sides are still cooling off after a stopped-out setup at the last closed bar (for the scanner). */
export function coolingSides(tf: ChartTimeframe, bars: Candle[], htfBars: Candle[], dayBars: Candle[] | undefined, nowSec: number, spread: number): Record<Side, boolean> {
  const none = { long: false, short: false };
  const period = TIMEFRAME_SECONDS[tf];
  const closed = lastClosed(bars, period, nowSec) + 1;
  if (closed < R.minBars || lastClosed(htfBars, TIMEFRAME_SECONDS[BIAS_TIMEFRAME[tf]], nowSec) + 1 < R.minBars) return none;
  const dayAt = dayRangeFn(tf === "1D" ? bars : dayBars);
  if (dayAt(nowSec) === null) return none;
  const ltf = { long: series(bars), short: series(mirror(bars)) };
  const hs = { long: series(htfBars), short: series(mirror(htfBars)) };
  const { coolUntil } = walk({ tf, bars, ltf, hs, dayAt, closed, spread });
  return { long: coolUntil.long >= closed - 1, short: coolUntil.short >= closed - 1 };
}

/** Bars to stay out after a stop-out: the cooling-off period (Donnelly ch. 12), at least one bar. */
export const cooldownBars = (tf: ChartTimeframe) => Math.max(1, Math.ceil((R.cooldownHours * 3600) / TIMEFRAME_SECONDS[tf]));

/** One execution chart. `bars`, `htfBars` and `dayBars` are oldest first; the last bar may still be forming. */
export function evaluateChart(tf: ChartTimeframe, bars: Candle[], htfBars: Candle[], nowSec: number, spread: number, dayBars?: Candle[]): LiveSetup {
  const htf = BIAS_TIMEFRAME[tf];
  const period = TIMEFRAME_SECONDS[tf];
  const hPeriod = TIMEFRAME_SECONDS[htf];
  const closed = lastClosed(bars, period, nowSec) + 1; // bars [0, closed) are closed
  const blank: MtfAlignment = { htf, htfTrend: "none", htfAdx: null, htfStructure: "none", ltfTrend: "none", aligned: false };
  if (closed < R.minBars || lastClosed(htfBars, hPeriod, nowSec) + 1 < R.minBars) {
    return waitAnswer(tf, blank, [`not enough closed ${tf}/${htf} history (need ${R.minBars} bars each)`]);
  }
  const dayAt = dayRangeFn(tf === "1D" ? bars : dayBars);
  if (dayAt(nowSec) === null) {
    return waitAnswer(tf, blank, [`need ${R.minDayBars} closed 1D candles to size the stop buffer (20% of the average day range); staying flat`]);
  }
  const ltf = { long: series(bars), short: series(mirror(bars)) };
  const hs = { long: series(htfBars), short: series(mirror(htfBars)) };
  const atr = ltf.long.atr;

  const mtfAt = (closeSec: number, side: Side | null): MtfAlignment => {
    const up = biasAt(hs.long, hPeriod, closeSec);
    const dn = biasAt(hs.short, hPeriod, closeSec);
    const htfTrend: Trend = up.up ? "up" : dn.up ? "down" : "none";
    const st = up.structure === "up" ? "up" : dn.structure === "up" ? "down" : "none";
    const j = lastClosed(bars, period, closeSec);
    return {
      htf,
      htfTrend,
      htfAdx: up.adx === null ? null : Math.round(up.adx * 10) / 10,
      htfStructure: st,
      ltfTrend: ltfTrend(ltf, j),
      aligned: side !== null && htfTrend === (side === "long" ? "up" : "down"),
    };
  };

  const { live, lastBlock } = walk({ tf, bars, ltf, hs, dayAt, closed, spread });

  if (!live) {
    const mtf = mtfAt(nowSec, null);
    const why =
      mtf.htfTrend === "none"
        ? [`${htf} is not trending (ADX ${mtf.htfAdx ?? "n/a"} vs 20, EMA20/EMA50 and structure): sideways or choppy, staying flat`]
        : [`${htf} trend ${mtf.htfTrend}; no confirmed pullback, compression breakout or liquidity sweep on ${tf} in the last ${R.lookbackBars} closed bars`];
    if (lastBlock) why.push(`last filter hit: ${lastBlock}`);
    return waitAnswer(tf, mtf, why);
  }

  const { side, i, raw, p } = live;
  const real = (v: number) => round2(side === "long" ? v : -v);
  const closeSec = bars[i].time + period;
  const mtf = mtfAt(closeSec, side);
  const bias = biasAt(hs[side], hPeriod, closeSec);
  const hour = new Date(closeSec * 1000).getUTCHours();
  // Checklist score: fixed points per condition, not a probability.
  const confidence = Math.min(
    100,
    40 +
      (bias.adx !== null && bias.adx >= R.strongHtfAdx ? 20 : 10) +
      (bias.structure === "up" ? 15 : 0) +
      (mtf.ltfTrend === (side === "long" ? "up" : "down") ? 10 : 0) +
      (p.rr >= 2.5 ? 5 : 0) +
      (hour >= 12 && hour < 16 ? 10 : 0),
  );
  return {
    id: `${tf}:${raw.type}:${side}:${bars[i].time}`,
    tf,
    direction: side === "long" ? "BUY" : "SELL",
    setupType: raw.type,
    confidence,
    entry: real(p.fill),
    stopLoss: real(p.stop),
    takeProfit: real(p.target),
    rewardToRisk: Math.floor(p.rr * 100) / 100,
    invalidationLevel: real(raw.anchor),
    keyLevels: raw.levels.map((l) => ({ label: words(l.label, side), price: real(l.price) })),
    mtfAlignment: mtf,
    triggeredAt: new Date(closeSec * 1000).toISOString(),
    reasoning: [
      `${htf} trend ${mtf.htfTrend} (ADX ${mtf.htfAdx}, structure ${mtf.htfStructure})`,
      words(raw.why, side),
      `stop beyond ${real(raw.anchor)}; target ${(Math.floor(p.rr * 100) / 100).toFixed(2)}R`,
    ],
    explain: buildExplain({
      side,
      bars,
      period,
      i,
      closed,
      geo: raw.geo,
      ema20: ltf[side].ema20,
      ema50: ltf[side].ema50,
      atr,
      adx: ltf.long.adx,
      htfBars,
      hPeriod,
      htfAdx: hs.long.adx,
      stopBuffer: raw.anchor - p.stop,
      risk: p.fill - p.stop,
    }),
  };
}

export interface LiveInput {
  /** Candles per timeframe, oldest first. Missing = unavailable. */
  bars: Partial<Record<ChartTimeframe, Candle[]>>;
  now: Date;
  /** Execution charts to answer for (default: every chart whose bars and bias bars are present). */
  timeframes?: ChartTimeframe[];
  spread?: number;
}

const ORDER: ChartTimeframe[] = ["1W", "1D", "4H", "1H", "30m", "15m", "5m", "1m"];

export function evaluateLiveSetups({ bars, now, timeframes, spread = R.defaultSpread }: LiveInput): LiveSetupState {
  const nowSec = Math.floor(now.getTime() / 1000);
  const tfs = (timeframes ?? ORDER).filter((tf) => ORDER.includes(tf));
  const setups = ORDER.filter((tf) => tfs.includes(tf)).map((tf) => {
    const b = bars[tf];
    const h = bars[BIAS_TIMEFRAME[tf]];
    if (!b?.length || !h?.length) {
      return waitAnswer(tf, { htf: BIAS_TIMEFRAME[tf], htfTrend: "none", htfAdx: null, htfStructure: "none", ltfTrend: "none", aligned: false }, [
        `${tf} or ${BIAS_TIMEFRAME[tf]} candles unavailable`,
      ]);
    }
    return evaluateChart(tf, b, h, nowSec, spread, bars["1D"]);
  });
  return { spread, setups };
}
