/**
 * PRE-SIGNALS (watchlist): opportunities that are developing but NOT confirmed. Never a BUY or SELL
 * by themselves: an item turns "confirmed" only when a strategy module's own entry rule triggers on
 * the same chart and side after it formed (that setup then goes through routing and validation like
 * any other), and "invalidated" when its thesis breaks. Closed bars only; nothing reads the forming bar.
 *
 *   compression         Bollinger bandwidth in its lowest 15% and the 20/50 EMAs squeezed together
 *                       (Murphy ch. 9: narrow bands precede a sharp move). Either side: the breakout
 *                       decides (Volatility Expansion / Asian Range / Strict Trend continuation).
 *   range-edge /        price within 0.5 ATR of a tested range edge in a ranging market (Murphy ch. 4;
 *   repeated-rejection  Brooks: buy low, sell high in a range); "repeated rejection" when the edge has
 *                       held 3+ times. Confirmed by Mean Reversion or a Liquidity Sweep at that edge;
 *                       invalidated by a genuine breakout (a close 0.5 ATR beyond the edge).
 *   divergence          a new swing extreme with a weaker RSI (Murphy ch. 10): momentum fading.
 *                       Invalidated by a close beyond that extreme.
 *   fvg-pending         an unfilled Fair Value Gap in a trend's direction, waiting for the retest.
 *   asian-pending       the Asian range is set and London / New York haven't broken it yet.
 *   structure-shift     the raw regime reads a reversal that isn't confirmed yet (needs 2 bars).
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import { findRange } from "../setups/range-engine";
import type { SetupSide } from "../setups/types";
import { EARLY_CONFIG } from "./config";
import type { ChartInput } from "./setup";
import type { EarlySetup, Regime, StrategyId, Zone } from "./types";

/** A module trigger seen in the lookback (any routing outcome): what can confirm a watch item. */
export interface SeenTrigger {
  tf: ChartTimeframe;
  strategy: StrategyId;
  side: SetupSide;
  /** Trigger bar index on its chart. */
  index: number;
  id: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toFixed(2);
const iso = (sec: number) => new Date(sec * 1000).toISOString();

interface Draft extends Omit<EarlySetup, "status" | "since" | "id"> {
  /** Bar index (on its chart) where the conditions first appeared. */
  from: number;
  /** Strategies whose trigger after `from` (same side, or either side when side is null) confirms it. */
  confirmWith: StrategyId[];
  /** Real price; a close beyond it (against `side`) invalidates. */
  invalidAt: number | null;
}

/** Resolve a draft's status from what happened after it formed. */
function resolve(d: Draft, chart: ChartInput, seen: SeenTrigger[]): EarlySetup | null {
  const c = EARLY_CONFIG;
  const last = chart.closed - 1;
  if (d.from < 0 || d.from > last) return null;
  const confirm = seen.find((t) => t.tf === d.tf && t.index > d.from && d.confirmWith.includes(t.strategy) && (d.side === null || t.side === d.side));
  let status: EarlySetup["status"] = "early";
  let resolvedAt = Infinity;
  let confirmedBy: string | undefined;
  if (confirm) {
    status = "confirmed";
    resolvedAt = confirm.index;
    confirmedBy = confirm.id;
  }
  if (d.invalidAt !== null && d.side !== null) {
    for (let k = d.from + 1; k <= last && k < resolvedAt; k++) {
      const close = chart.bars[k].close;
      if (d.side === "long" ? close < d.invalidAt : close > d.invalidAt) {
        status = "invalidated";
        resolvedAt = k;
        confirmedBy = undefined;
        break;
      }
    }
  }
  if (status === "early" && last - d.from > c.maxAgeBars) return null; // nothing happened: dropped
  if (status !== "early" && last - resolvedAt > c.showResolvedBars) return null;
  const { from, confirmWith, invalidAt, ...rest } = d;
  void confirmWith;
  void invalidAt;
  return {
    ...rest,
    id: `${d.kind}:${d.tf}:${d.side ?? "both"}:${chart.bars[from].time}`,
    status,
    since: iso(chart.bars[from].time + TIMEFRAME_SECONDS[d.tf]),
    ...(confirmedBy ? { confirmedBy } : {}),
  };
}

function compression(chart: ChartInput, regime: Regime): Draft | null {
  const c = EARLY_CONFIG;
  const x = chart.pair.long;
  const last = chart.closed - 1;
  const squeezed = (k: number) =>
    chart.regime.bwPct[k] <= c.compressionPct && x.atr[k] > 0 && Math.abs(x.ema20[k] - x.ema50[k]) <= c.emaCompressionAtr * x.atr[k];
  // The squeeze must be on now (or have ended within 3 bars, so a fresh breakout can confirm it).
  let end = -1;
  for (let k = last; k >= Math.max(0, last - 3); k--) if (squeezed(k)) {
    end = k;
    break;
  }
  if (end < 0) return null;
  let from = end;
  while (from - 1 >= 0 && squeezed(from - 1) && end - from < c.maxAgeBars) from--;
  let hi = -Infinity;
  let lo = Infinity;
  for (let k = Math.max(0, end - 19); k <= end; k++) {
    hi = Math.max(hi, chart.bars[k].high);
    lo = Math.min(lo, chart.bars[k].low);
  }
  const lean = chart.regime.structure[end];
  return {
    kind: "compression",
    tf: chart.tf,
    side: null,
    regime,
    from,
    evidence: [
      `Bollinger band width at the ${Math.round(chart.regime.bwPct[end])}th percentile of 100 bars (a squeeze).`,
      `20-EMA and 50-EMA within ${(Math.abs(x.ema20[end] - x.ema50[end]) / x.atr[end]).toFixed(2)} ATR of each other.`,
      ...(lean === "up" || lean === "down" ? [`Swing structure leans ${lean} (not a direction call).`] : []),
    ],
    trigger: `A strong close above ${fmt(hi)} (BUY side) or below ${fmt(lo)} (SELL side) with expanding ATR.`,
    triggerLevel: null,
    invalidation: "None until it breaks: a squeeze resolves either way. Dropped if nothing happens within 24 bars.",
    invalidationLevel: null,
    strategy: "volatility-expansion",
    confirmWith: ["volatility-expansion", "asian-range", "strict-trend"],
    invalidAt: null,
  };
}

function rangeEdges(chart: ChartInput, regime: Regime): Draft[] {
  const c = EARLY_CONFIG;
  if (regime !== "ranging" && chart.regime.raw[chart.closed - 1] !== "ranging") return [];
  const out: Draft[] = [];
  const last = chart.closed - 1;
  for (const side of ["long", "short"] as SetupSide[]) {
    const x = chart.pair[side];
    const atr = x.atr[last];
    if (!(atr > 0)) continue;
    const range = findRange(x.b, last + 1, atr);
    if (!range) continue;
    const real = (v: number) => (side === "long" ? v : -v);
    const near = (k: number) => x.b[k].low <= range.support + c.edgeAtr * atr && x.b[k].close >= range.support - 0.5 * atr;
    if (!near(last)) continue;
    let from = last;
    while (from - 1 >= 0 && near(from - 1) && last - from < c.maxAgeBars) from--;
    const repeated = range.supportTouches >= c.minRejections;
    const edge = side === "long" ? "support" : "resistance";
    const rsi = side === "long" ? x.rsi[last] : 100 - x.rsi[last];
    const invalid = range.support - 0.5 * atr;
    out.push({
      kind: repeated ? "repeated-rejection" : "range-edge",
      tf: chart.tf,
      side,
      regime,
      from,
      evidence: [
        `Price at the range ${edge} ${fmt(real(range.support))} (within ${c.edgeAtr} ATR); the other edge ${fmt(real(range.resistance))}.`,
        `${edge[0].toUpperCase()}${edge.slice(1)} tested ${range.supportTouches} time${range.supportTouches === 1 ? "" : "s"}${repeated ? " (repeated rejection)" : ""}.`,
        `RSI ${rsi.toFixed(1)} (${side === "long" ? "as is" : "mirrored for a SELL"}): ${rsi <= 35 ? "stretched" : "not stretched yet"}.`,
      ],
      trigger: `A ${side === "long" ? "bull" : "bear"} rejection bar closing back ${side === "long" ? "above" : "below"} ${fmt(real(range.support))} with RSI stretch or a divergence (Mean Reversion), or a sweep ${side === "long" ? "below" : "above"} it that closes back inside (Liquidity Sweep).`,
      triggerLevel: r2(real(range.support)),
      invalidation: `A close ${side === "long" ? "below" : "above"} ${fmt(real(invalid))} (0.5 ATR beyond the ${edge}): a genuine breakout ends the range.`,
      invalidationLevel: r2(real(invalid)),
      strategy: "mean-reversion",
      confirmWith: ["mean-reversion", "liquidity-sweep"],
      invalidAt: real(invalid),
    });
  }
  return out;
}

function divergences(chart: ChartInput, regime: Regime): Draft[] {
  const out: Draft[] = [];
  const last = chart.closed - 1;
  for (const side of ["long", "short"] as SetupSide[]) {
    const x = chart.pair[side];
    const lows = x.lows.filter((p) => p.confirmedAt <= last);
    const a = lows.at(-2);
    const b = lows.at(-1);
    if (!a || !b || b.index - a.index > 30) continue;
    if (!(b.price < a.price && x.rsi[b.index] > x.rsi[a.index])) continue;
    // The swing high between the two lows: a close above it is the structure shift.
    let mid = -Infinity;
    for (let k = a.index; k <= b.index; k++) mid = Math.max(mid, x.b[k].high);
    const real = (v: number) => (side === "long" ? v : -v);
    out.push({
      kind: "divergence",
      tf: chart.tf,
      side,
      regime,
      from: b.confirmedAt,
      evidence: [
        `${side === "long" ? "Lower low" : "Higher high"} ${fmt(real(b.price))} after ${fmt(real(a.price))}, with ${side === "long" ? "a higher" : "a lower"} RSI (${(side === "long" ? x.rsi[a.index] : 100 - x.rsi[a.index]).toFixed(1)} → ${(side === "long" ? x.rsi[b.index] : 100 - x.rsi[b.index]).toFixed(1)}): momentum fading.`,
      ],
      trigger: `A close ${side === "long" ? "above" : "below"} ${fmt(real(mid))} (the swing between the two ${side === "long" ? "lows" : "highs"}) and a strategy's entry in that direction.`,
      triggerLevel: r2(real(mid)),
      invalidation: `A close ${side === "long" ? "below" : "above"} ${fmt(real(b.price))}: the ${side === "long" ? "low" : "high"} gave way.`,
      invalidationLevel: r2(real(b.price)),
      strategy: "liquidity-sweep",
      confirmWith: ["liquidity-sweep", "mean-reversion", "fvg", "volatility-expansion"],
      invalidAt: real(b.price),
    });
  }
  return out;
}

function fromZones(chart: ChartInput, regime: Regime, dir: number, zones: Zone[]): Draft[] {
  const out: Draft[] = [];
  const last = chart.closed - 1;
  const indexOf = (sec: number) => {
    for (let k = last; k >= 0; k--) if (chart.bars[k].time <= sec) return k;
    return -1;
  };
  for (const z of zones) {
    if (z.tf !== chart.tf) continue;
    if (z.kind === "fvg" && (z.state === "untouched" || z.state === "partially mitigated") && z.side) {
      const want = z.side === "long" ? 1 : -1;
      if (!(regime === "trending" && dir === want)) continue;
      const long = z.side === "long";
      out.push({
        kind: "fvg-pending",
        tf: chart.tf,
        side: z.side,
        regime,
        from: indexOf(z.since),
        evidence: [`Unfilled ${long ? "bullish" : "bearish"} Fair Value Gap ${fmt(z.low)}–${fmt(z.high)} (${z.state}) in the ${long ? "up" : "down"}trend.`],
        trigger: `Price returns into ${fmt(z.low)}–${fmt(z.high)} and a bar closes back ${long ? "up" : "down"} out of it (FVG continuation).`,
        triggerLevel: long ? z.high : z.low,
        invalidation: `A close ${long ? "below" : "above"} ${fmt(long ? z.low : z.high)} (the gap fails).`,
        invalidationLevel: long ? z.low : z.high,
        strategy: "fvg",
        confirmWith: ["fvg"],
        invalidAt: long ? z.low : z.high,
      });
    }
    if (z.kind === "asian-range" && z.state === "set") {
      out.push({
        kind: "asian-pending",
        tf: chart.tf,
        side: null,
        regime,
        from: indexOf(z.since),
        evidence: [`Asian range set: ${fmt(z.low)}–${fmt(z.high)}; not broken yet.`],
        trigger: `A strong-bodied close above ${fmt(z.high)} or below ${fmt(z.low)} during London or New York hours.`,
        triggerLevel: null,
        invalidation: "Dropped at the end of the New York window if it never breaks.",
        invalidationLevel: null,
        strategy: "asian-range",
        confirmWith: ["asian-range"],
        invalidAt: null,
      });
    }
  }
  return out;
}

function structureShift(chart: ChartInput, regime: Regime): Draft | null {
  const last = chart.closed - 1;
  if (chart.regime.raw[last] !== "reversal" || regime === "reversal") return null;
  // The raw reading's direction: the reversal is against the confirmed trend.
  const d = -chart.regime.dir[last] || 0;
  if (d === 0) return null;
  const side: SetupSide = d > 0 ? "long" : "short";
  const items = chart.regime.items[last].filter((it) => it.ok).map((it) => it.text);
  return {
    kind: "structure-shift",
    tf: chart.tf,
    side,
    regime,
    from: last,
    evidence: [`Reversal reading not confirmed yet (needs 2 closed bars): ${items.join("; ")}.`],
    trigger: `The reversal confirmed on the next close, then a ${side === "long" ? "BUY" : "SELL"} entry from a sweep, a Fair Value Gap or an expansion in the new direction.`,
    triggerLevel: null,
    invalidation: "The raw reading returns to the old trend.",
    invalidationLevel: null,
    strategy: "liquidity-sweep",
    confirmWith: ["liquidity-sweep", "fvg", "volatility-expansion"],
    invalidAt: null,
  };
}

/** Every chart's PRE-SIGNALS, newest first. `seen`: every module trigger in the lookback (any outcome). */
export function earlySetups(charts: Partial<Record<ChartTimeframe, ChartInput>>, zones: Zone[], seen: SeenTrigger[]): EarlySetup[] {
  const out: EarlySetup[] = [];
  for (const tf of EARLY_CONFIG.timeframes) {
    const chart = charts[tf];
    if (!chart || chart.closed < 2) continue;
    const last = chart.closed - 1;
    const regime = chart.regime.regime[last];
    const dir = chart.regime.dir[last];
    const drafts: Draft[] = [];
    if (regime !== "high-volatility") {
      const comp = compression(chart, regime);
      if (comp) drafts.push(comp);
      drafts.push(...rangeEdges(chart, regime), ...divergences(chart, regime), ...fromZones(chart, regime, dir, zones));
      const shift = structureShift(chart, regime);
      if (shift) drafts.push(shift);
    }
    for (const d of drafts) {
      const e = resolve(d, chart, seen);
      if (e) out.push(e);
    }
  }
  const seenIds = new Set<string>();
  return out.filter((e) => !seenIds.has(e.id) && seenIds.add(e.id)).sort((a, b) => Date.parse(b.since) - Date.parse(a.since));
}
