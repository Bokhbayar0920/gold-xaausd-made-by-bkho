/**
 * Technical agent: where to enter.
 *
 * Looks for price levels where buyers (for a long) or sellers (for a
 * short) have already shown up, and picks the zone where the most of them
 * line up, close enough to price to be reached. What it looks at depends
 * on the trading mode (lib/signal/modes.ts):
 *
 *   Scalp      M5 order blocks and liquidity sweeps, M5 and M15 swings
 *   Day trade  M30 order blocks and sweeps, H1 swings, today's and
 *              yesterday's high/low, the last Asian, London and New York
 *              session highs/lows
 *   Swing      H4 order blocks and sweeps, H4 and D1 swings, the 50- and
 *              200-day EMAs
 *
 * Candidates (long side shown; a short mirrors it):
 *   - Swings: lows where price turned up.
 *   - Order blocks: the last down candle before an impulsive move up that
 *     broke its high. Big buyers often defend that candle's range when price
 *     comes back. Ignored once a later candle closes below it.
 *   - Liquidity sweeps: a candle that wicked below a prior swing low and
 *     closed back above it: stops under the low were taken and buyers stepped
 *     in. Ignored once a later candle closes below the wick.
 *   - Day and session lows, and moving averages below price.
 *
 * Candidates close together merge into clusters no wider than a zone may be.
 * Each cluster is scored by the weight of what's in it, discounted by its
 * distance from price; the best one becomes the entry zone.
 *
 * Pure function over closed candles: the zone only moves when a candle closes.
 */
import type { ModeProfile } from "../modes";
import type { Candle, Direction, Session, Timeframe, ZoneSource, ZoneSourceKind } from "../../types";
import type { SwingPoint } from "../indicators";

/** Fixed weights; the mode decides the weights of the swings and levels it hands in. */
export const SOURCE_WEIGHTS = { "order-block": 1.5, "liquidity-sweep": 1.5 } as const;

interface Candidate {
  kind: ZoneSourceKind;
  low: number;
  high: number;
  weight: number;
  tf?: Timeframe;
  time?: number;
  period?: number;
  session?: Session;
  day?: "today" | "previous";
}

export interface SwingSet {
  tf: Timeframe;
  weight: number;
  highs: SwingPoint[];
  lows: SwingPoint[];
}

/** A range with a high and a low (a day or a session). Longs use its low, shorts its high. */
export interface RangeLevel {
  kind: "day-level" | "session-level";
  high: number;
  low: number;
  weight: number;
  time?: number;
  session?: Session;
  day?: "today" | "previous";
}

export interface EmaLevel {
  tf: Timeframe;
  period: number;
  value: number;
  weight: number;
}

export interface TechnicalInput {
  direction: Direction;
  price: number;
  /** Close of the last completed entry-timeframe candle: the stable reference. */
  refClose: number;
  /** The mode's volatility unit in dollars (15-minute or daily ATR). */
  unit: number;
  profile: ModeProfile["technical"];
  entryTf: Timeframe;
  /** Closed candles of the entry timeframe, oldest first (order blocks and sweeps). */
  entryBars: Candle[];
  /** ATR of the entry timeframe (order-block displacement). */
  entryAtr: number;
  swings: SwingSet[];
  ranges?: RangeLevel[];
  emas?: EmaLevel[];
}

export interface TechnicalZone {
  zone: { low: number; high: number };
  /** What lines up in the zone, strongest first (at most 4). */
  sources: ZoneSource[];
  confluence: number;
  /** The strongest source, as a single level and an English label (for the narrative). */
  anchor: { price: number; label: string };
}

const finite = (x: number | undefined): x is number => typeof x === "number" && Number.isFinite(x);
const half = {
  round: (x: number) => Math.round(x * 2) / 2,
  floor: (x: number) => Math.floor(x * 2) / 2,
  ceil: (x: number) => Math.ceil(x * 2) / 2,
};
const day = (unix: number) =>
  new Date(unix * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const SESSION_NAME: Record<Session, string> = { asia: "Asian", london: "London", "new-york": "New York" };
export const BAR_SECONDS: Record<Timeframe, number> = { M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14_400, D1: 86_400 };

/** English label for a source, used by the (English) narrative. The UI builds its own, translated. */
export function sourceLabel(s: ZoneSource, direction: Direction): string {
  const side = direction === "long" ? "low" : "high";
  const when = s.time !== undefined ? `${day(s.time)} ` : "";
  const tf = s.tf ? `${s.tf} ` : "";
  switch (s.kind) {
    case "swing":
      return `${when}${tf}swing ${side}`;
    case "order-block":
      return `${when}${tf}${direction === "long" ? "bullish" : "bearish"} order block`;
    case "liquidity-sweep":
      return `${when}${tf}liquidity sweep`;
    case "ema":
      return `${s.period ?? 50}-period ${s.tf ? `${s.tf} ` : ""}EMA`;
    case "day-level":
      return `${s.day === "previous" ? "yesterday's" : "today's"} ${side}`;
    case "session-level":
      return `${SESSION_NAME[s.session ?? "asia"]} session ${side}`;
    case "fallback":
      return "half the reachable distance from price";
  }
}

/**
 * Unmitigated order blocks for one side. Long: a down candle followed, within
 * 3 bars, by a close above its high and a move of `displacement` ATRs. The zone
 * is its low to its open (the body's top).
 */
export function orderBlocks(bars: Candle[], direction: Direction, atr: number, lookback: number, displacement = 1.5): Candidate[] {
  const out: Candidate[] = [];
  const long = direction === "long";
  const start = Math.max(0, bars.length - lookback);
  for (let i = start; i < bars.length - 3; i++) {
    const c = bars[i];
    if (long ? c.close >= c.open : c.close <= c.open) continue;
    const next = bars.slice(i + 1, i + 4);
    const broke = next.some((b) => (long ? b.close > c.high : b.close < c.low));
    const reach = long ? Math.max(...next.map((b) => b.high)) - c.close : c.close - Math.min(...next.map((b) => b.low));
    if (!broke || reach < displacement * atr) continue;
    const later = bars.slice(i + 4);
    // Broken: a later close through the far side.
    if (later.some((b) => (long ? b.close < c.low : b.close > c.high))) continue;
    out.push({
      kind: "order-block",
      low: long ? c.low : c.open,
      high: long ? c.open : c.high,
      time: c.time,
      weight: SOURCE_WEIGHTS["order-block"],
    });
  }
  return out;
}

/**
 * Recent liquidity sweeps for one side. Long: a candle whose low pierced an
 * earlier swing low and that closed back above it. The candidate spans the
 * wick's extreme to the swept level. `barSeconds` is the candles' length
 * (a swing is confirmed 3 bars after it forms).
 */
export function liquiditySweeps(
  bars: Candle[],
  direction: Direction,
  levels: SwingPoint[],
  lookback: number,
  barSeconds = 3600,
): Candidate[] {
  const out: Candidate[] = [];
  const long = direction === "long";
  const start = Math.max(0, bars.length - lookback);
  for (let j = start; j < bars.length; j++) {
    const b = bars[j];
    const prior = levels.filter((s) => s.time <= b.time - 3 * barSeconds);
    const swept = prior
      .filter((s) => (long ? b.low < s.price && b.close > s.price : b.high > s.price && b.close < s.price))
      .sort((a, c) => (long ? c.price - a.price : a.price - c.price))[0];
    if (!swept) continue;
    const later = bars.slice(j + 1);
    if (later.some((x) => (long ? x.close < b.low : x.close > b.high))) continue;
    out.push({
      kind: "liquidity-sweep",
      low: long ? b.low : swept.price,
      high: long ? swept.price : b.high,
      time: b.time,
      weight: SOURCE_WEIGHTS["liquidity-sweep"],
    });
  }
  return out;
}

/** Every candidate for one side, before distance filtering. */
function candidates(input: TechnicalInput): Candidate[] {
  const { direction, entryTf, profile } = input;
  const long = direction === "long";
  const out: Candidate[] = [];
  for (const set of input.swings) {
    for (const p of long ? set.lows : set.highs) {
      out.push({ kind: "swing", tf: set.tf, low: p.price, high: p.price, time: p.time, weight: set.weight });
    }
  }
  const entrySwings = input.swings.find((s) => s.tf === entryTf);
  out.push(
    ...orderBlocks(input.entryBars, direction, input.entryAtr, profile.orderBlockLookback, profile.displacementAtr).map((c) => ({ ...c, tf: entryTf })),
    ...liquiditySweeps(
      input.entryBars,
      direction,
      entrySwings ? (long ? entrySwings.lows : entrySwings.highs) : [],
      profile.sweepLookback,
      BAR_SECONDS[entryTf],
    ).map((c) => ({ ...c, tf: entryTf })),
  );
  for (const r of input.ranges ?? []) {
    const p = long ? r.low : r.high;
    out.push({ kind: r.kind, low: p, high: p, weight: r.weight, time: r.time, session: r.session, day: r.day });
  }
  for (const e of input.emas ?? []) {
    if (finite(e.value)) out.push({ kind: "ema", tf: e.tf, period: e.period, low: e.value, high: e.value, weight: e.weight });
  }
  return out;
}

/**
 * The entry zone for one side. Chosen from the last closed candle's close, so it
 * doesn't move with every tick. If the live price has already broken through
 * that zone's far edge, the level failed: choose again from the live price.
 */
export function findEntryZone(input: TechnicalInput): TechnicalZone {
  const all = candidates(input);
  const stable = selectZone(input, all, input.refClose);
  const broken = input.direction === "long" ? input.price <= stable.zone.low : input.price >= stable.zone.high;
  return broken ? selectZone(input, all, input.price) : stable;
}

/** The best zone as seen from `ref` (the price the candidates are measured from). */
function selectZone(input: TechnicalInput, all: Candidate[], ref: number): TechnicalZone {
  const { direction, unit, profile } = input;
  const long = direction === "long";
  const maxDist = profile.maxEntryDistance * unit;

  /** Distance from ref to a range's near edge (0 if inside it, negative if past it). */
  const nearDistance = (lo: number, hi: number) => (long ? ref - hi : lo - ref);
  const inReach = all.filter((c) => {
    const onSide = long ? c.low < ref : c.high > ref;
    return onSide && nearDistance(c.low, c.high) <= maxDist;
  });
  if (inReach.length === 0) return fallbackZone(input, ref);

  // Cluster, walking away from price.
  inReach.sort((a, b) => (long ? b.high - a.high : a.low - b.low));
  const gap = profile.clusterGap * unit;
  const maxW = profile.maxZoneWidth * unit;
  const minW = profile.minZoneWidth * unit;
  const clusters: Candidate[][] = [];
  for (const c of inReach) {
    const current = clusters[clusters.length - 1];
    const lo = current ? Math.min(...current.map((x) => x.low)) : 0;
    const hi = current ? Math.max(...current.map((x) => x.high)) : 0;
    const near = current && (long ? c.high >= lo - gap : c.low <= hi + gap);
    // A cluster may not grow wider than a zone can be: no chaining levels into one long run.
    const span = current ? Math.max(hi, c.high) - Math.min(lo, c.low) : 0;
    if (near && span <= maxW) current.push(c);
    else clusters.push([c]);
  }

  const scored = clusters.map((members) => {
    const lo = Math.min(...members.map((m) => m.low));
    const hi = Math.max(...members.map((m) => m.high));
    const score = members.reduce((s, m) => s + m.weight, 0);
    const distUnits = Math.max(0, nearDistance(lo, hi)) / unit;
    return { members, lo, hi, score, utility: score / (1 + profile.distancePenalty * distUnits) };
  });
  scored.sort((a, b) => b.utility - a.utility);
  const best = scored[0];
  const members = [...best.members].sort((a, b) => b.weight - a.weight);
  const strongest = members[0];

  let lo = best.lo;
  let hi = best.hi;
  // A single wide source (a long sweep wick or a big order-block candle) is cut to its middle.
  if (hi - lo > maxW) {
    const centre = (strongest.low + strongest.high) / 2;
    lo = centre - maxW / 2;
    hi = centre + maxW / 2;
    // Trimming must not drag the far edge past the reference price (the zone would be born
    // broken). Then take the cluster's far end instead: the deepest part of the source,
    // next to its invalidation. Every member's far side is beyond the reference, so this
    // one is too, and it depends on structure only, not on the live price.
    if (long && lo >= ref) {
      lo = best.lo;
      hi = best.lo + maxW;
    } else if (!long && hi <= ref) {
      hi = best.hi;
      lo = best.hi - maxW;
    }
  }
  if (hi - lo < minW) {
    // Widen toward price, where the order fills first.
    if (long) hi = lo + minW;
    else lo = hi - minW;
  }
  // The structural (far) edge is rounded away from price, the near edge to the nearest half dollar.
  const zone = long ? { low: half.floor(lo), high: half.round(hi) } : { low: half.round(lo), high: half.ceil(hi) };
  if (zone.high <= zone.low) zone.high = zone.low + 0.5;

  const toSource = (m: Candidate): ZoneSource => ({
    kind: m.kind,
    ...(m.tf ? { tf: m.tf } : {}),
    low: Math.round(m.low * 100) / 100,
    high: Math.round(m.high * 100) / 100,
    ...(m.time !== undefined ? { time: m.time } : {}),
    ...(m.period !== undefined ? { period: m.period } : {}),
    ...(m.session ? { session: m.session } : {}),
    ...(m.day ? { day: m.day } : {}),
  });
  const top = members.slice(0, 4).map(toSource);
  return {
    zone,
    sources: top,
    confluence: Math.min(1, best.score / profile.fullConfluence),
    anchor: { price: Math.round((strongest.low + strongest.high) / 2), label: sourceLabel(top[0], direction) },
  };
}

/** No structure in reach: half the reachable distance from the reference price. */
function fallbackZone(input: TechnicalInput, from: number): TechnicalZone {
  const { direction, unit, profile } = input;
  const long = direction === "long";
  // Measured from the reference only (the last close, or the live price once a zone has broken;
  // see findEntryZone), so the fallback holds still between candle closes.
  const anchor = from + (long ? -1 : 1) * (profile.maxEntryDistance / 2) * unit;
  const width = ((profile.minZoneWidth + profile.maxZoneWidth) / 2) * unit;
  const zone = long
    ? { low: half.floor(anchor), high: half.round(anchor + width) }
    : { low: half.round(anchor - width), high: half.ceil(anchor) };
  if (zone.high <= zone.low) zone.high = zone.low + 0.5;
  const source: ZoneSource = { kind: "fallback", low: Math.round(anchor * 100) / 100, high: Math.round(anchor * 100) / 100 };
  return { zone, sources: [source], confluence: 0, anchor: { price: Math.round(anchor), label: sourceLabel(source, direction) } };
}

/** Where price is relative to the zone, and how far it has to go. */
export function zonePosition(direction: Direction, price: number, zone: { low: number; high: number }) {
  const long = direction === "long";
  const toZone = long ? price - zone.high : zone.low - price;
  if (toZone > 0) return { position: "waiting" as const, distance: Math.round(toZone * 100) / 100 };
  const past = long ? price < zone.low : price > zone.high;
  return { position: past ? ("past-zone" as const) : ("in-zone" as const), distance: 0 };
}
