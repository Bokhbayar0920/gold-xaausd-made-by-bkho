/**
 * Signal engine: turns candles and macro data into the verdict, trade
 * levels, scenario models and evidence. A pure function, so the same
 * inputs always give the same signal and it can be unit-tested offline.
 *
 * Pipeline
 *   1. Shift futures candles onto spot; drop still-forming bars so levels
 *      only move when a candle closes.
 *   2. Score six inputs from −1 (bearish for gold) to +1 (bullish):
 *      daily trend, hourly trend, MACD, RSI, dollar index, 10-year yield.
 *   3. Weighted average -> score -> Strong sell … Strong buy.
 *   4. Build a long and a short setup from swing structure and ATR. The
 *      plan uses whichever side the score leans to.
 *   5. Write the evidence and the narrative from the same numbers.
 */
import { aggregateCandles, shiftCandles } from "../candles";
import { fmtLevel, fmtSigned } from "../format";
import { dollarRow, eventRow, yieldRow } from "../macro";
import type { FullSignal, SignalComponent } from "../market-api";
import { eventRiskAt } from "../risk";
import type { MacroSnapshot } from "../server/market-data";
import type { Bias, Candle, Direction, Recommendation, ScenarioModel, TechnicalSignal, TrendKind } from "../types";
import { nextScheduledEvent } from "./calendar";
import { atr, closeChangeStdev, ema, last, macd, rsi, swings, type SwingPoint } from "./indicators";
import { writeNarrative } from "./narrative";

const TREND_LABEL: Record<TrendKind, string> = {
  up: "Uptrend",
  down: "Downtrend",
  recovering: "Recovering",
  "pulling-back": "Pulling back",
  unclear: "Trend unclear",
};

export const SIGNAL_CONFIG = {
  /** Relative importance of each input. Higher timeframes and macro outweigh oscillators. */
  weights: { d1Trend: 2, h1Trend: 1.5, macd: 1, rsi: 1, dxy: 1.5, us10y: 1.5 },
  /** |input score| below this counts as neutral everywhere: bias tags, wording, evidence lists. */
  neutral: 0.1,
  /** |score| at or above `lean` is a Buy/Sell; at or above `strong`, a Strong one. */
  lean: 0.15,
  strong: 0.5,
  /** Most the signal can add to the no-edge odds (10 points at a score of ±1). */
  maxEdge: 0.1,
  /** Macro moves that count as a full-strength input. */
  dxyFullPct: 0.5,
  yieldFullBp: 8,
  /** Level construction, in multiples of the daily ATR. */
  stopBufferAtr: 0.3,
  zoneWidthAtr: 0.25,
  maxEntryDistanceAtr: 1.2,
  minTargetGapAtr: 0.25,
  /** Targets in multiples of the risk (R) from the zone's midpoint. */
  tp1MinR: 1,
  tp1FallbackR: 1.5,
  tp2MinR: 2,
  tp2FallbackR: 2.5,
} as const;

export interface SignalInput {
  /** H1 candles (futures), oldest first, may include the forming bar. */
  hourly: Candle[];
  /** D1 candles (futures), oldest first, may include today's forming bar. */
  daily: Candle[];
  macro: MacroSnapshot;
  now: Date;
  /** spot − futures, applied to every price. 0 leaves prices in futures terms. */
  shift: number;
  /**
   * Live spot price, if known. Used as the current price instead of the
   * last (delayed) futures close, so levels and text match the screen.
   * Ignored if it's more than 2% from the shifted close.
   */
  spot?: number;
  candlesAsOf: string;
}

export interface Level {
  price: number;
  label: string;
}

export interface Setup {
  direction: Direction;
  zone: { low: number; high: number };
  entry: number;
  stop: number;
  risk: number;
  anchor: Level;
  tp1: Level;
  tp2: Level;
  noStop: Level;
}

const HOUR = 3600;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const finite = (x: number | undefined): x is number => typeof x === "number" && Number.isFinite(x);
const biasOf = (score: number): Bias =>
  score >= SIGNAL_CONFIG.neutral ? "bullish" : score <= -SIGNAL_CONFIG.neutral ? "bearish" : "neutral";

export const fmtDay = (unixSeconds: number) =>
  new Date(unixSeconds * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function recommendationFor(score: number): Recommendation {
  const { lean, strong } = SIGNAL_CONFIG;
  if (score >= strong) return "strong_buy";
  if (score >= lean) return "buy";
  if (score <= -strong) return "strong_sell";
  if (score <= -lean) return "sell";
  return "hold";
}

/* ------------------------------------------------------------------ */
/* Scored inputs                                                       */
/* ------------------------------------------------------------------ */

/** ±0.5 for price vs the slow average, ±0.5 for fast vs slow. */
function trendScore(price: number, fast: number, slow: number) {
  return (price > slow ? 0.5 : -0.5) + (fast > slow ? 0.5 : -0.5);
}

function trendComponent(
  id: "d1Trend" | "h1Trend",
  price: number,
  fast: number | undefined,
  slow: number | undefined,
): SignalComponent {
  const daily = id === "d1Trend";
  const label = daily ? "Daily trend" : "Hourly trend";
  const weight = SIGNAL_CONFIG.weights[id];
  if (!finite(fast) || !finite(slow)) {
    return {
      id, label, group: "technical", score: 0, weight, available: false,
      reading: "Not enough data",
      sentence: `There isn't enough ${daily ? "daily" : "hourly"} history for the ${daily ? "50-day" : "50-hour"} average, so the ${label.toLowerCase()} is left out.`,
    };
  }
  const score = trendScore(price, fast, slow);
  const s = fmtLevel(Math.round(slow));
  const f = fmtLevel(Math.round(fast));
  const unit = daily ? "day" : "hour";
  const chart = daily ? "daily" : "hourly";
  // Same sentence with or without the averages' prices: the 50-hour EMA can anchor the entry zone.
  const say = (sv: string, fv: string) =>
    score > 0
      ? `Price is above the 50-${unit} EMA${sv} and the 20-${unit}${fv} is above it, so the ${chart} trend is up.`
      : score < 0
        ? `Price is below the 50-${unit} EMA${sv} and the 20-${unit}${fv} is below it, so the ${chart} trend is down.`
        : price > slow
          ? `Price is back above the 50-${unit} EMA${sv}, but the 20-${unit}${fv} is still below it, so the ${chart} trend is only turning up.`
          : `Price has slipped below the 50-${unit} EMA${sv} while the 20-${unit}${fv} is still above it: a pullback inside a ${chart} uptrend.`;
  return {
    id, label, group: "technical", score, weight, available: true,
    reading: daily ? `${price > slow ? "Above" : "Below"} ${s}` : `20 ${fast > slow ? ">" : "<"} 50`,
    sentence: say(` (${s})`, ` (${f})`),
    publicReading: daily ? `${price > slow ? "Above" : "Below"} 50-day` : `20 ${fast > slow ? ">" : "<"} 50`,
    publicSentence: say("", ""),
  };
}

function macdComponent(hist: number[]): SignalComponent {
  const weight = SIGNAL_CONFIG.weights.macd;
  const h = hist[hist.length - 1];
  const prev = hist[hist.length - 2];
  if (!finite(h) || !finite(prev)) {
    return { id: "macd", label: "MACD", group: "technical", score: 0, weight, available: false, reading: "Not enough data", sentence: "There isn't enough hourly history for MACD." };
  }
  const rising = h > prev;
  const score = clamp((h > 0 ? 0.6 : -0.6) + (rising ? 0.4 : -0.4), -1, 1);
  const state =
    h > 0 ? (rising ? "upside momentum is building" : "upside momentum is fading")
          : (rising ? "downside momentum is fading" : "downside momentum is building");
  return {
    id: "macd", label: "MACD", group: "technical", score, weight, available: true,
    reading: fmtSigned(h, 2),
    sentence: `On the hourly chart the MACD histogram is ${h > 0 ? "positive" : "negative"} (${fmtSigned(h, 2)}) and ${rising ? "rising" : "falling"}, so ${state}.`,
  };
}

function rsiComponent(r: number | undefined): SignalComponent {
  const weight = SIGNAL_CONFIG.weights.rsi;
  if (!finite(r)) {
    return { id: "rsi", label: "RSI", group: "technical", score: 0, weight, available: false, reading: "Not enough data", sentence: "There isn't enough 4-hour history for RSI." };
  }
  // Linear between 35 and 65; past 70 / under 30 the move is stretched, so it counts for less.
  const score = r >= 70 ? 0.25 : r <= 30 ? -0.25 : clamp((r - 50) / 15, -1, 1);
  const v = r.toFixed(1);
  const sentence =
    r >= 70 ? `RSI(14) on the 4-hour chart is ${v}, overbought: buyers are strong but stretched, so it counts for less.`
    : r <= 30 ? `RSI(14) on the 4-hour chart is ${v}, oversold: sellers are strong but stretched, so it counts for less.`
    : Math.abs(score) < SIGNAL_CONFIG.neutral
      ? `RSI(14) on the 4-hour chart is ${v}, close to neutral.`
      : score > 0
        ? `RSI(14) on the 4-hour chart is ${v}, ${r >= 60 ? "so buyers have the upper hand" : "a mild tilt toward buyers"}.`
        : `RSI(14) on the 4-hour chart is ${v}, ${r <= 40 ? "so sellers have the upper hand" : "a mild tilt toward sellers"}.`;
  return { id: "rsi", label: "RSI", group: "technical", score, weight, available: true, reading: v, sentence };
}

function macroComponents(macro: MacroSnapshot): SignalComponent[] {
  const { dxy, us10y } = macro.indicators;
  const dollar = dollarRow(dxy, macro.errors.dxy);
  const yields = yieldRow(us10y, macro.errors.us10y);
  return [
    dxy
      ? {
          id: "dxy", label: "Dollar index", group: "fundamental", weight: SIGNAL_CONFIG.weights.dxy, available: true,
          // A stronger dollar is bearish for gold, so the sign flips.
          score: -clamp(dxy.changePct / SIGNAL_CONFIG.dxyFullPct, -1, 1),
          reading: dollar.change, sentence: dollar.detail,
        }
      : {
          id: "dxy", label: "Dollar index", group: "fundamental", weight: SIGNAL_CONFIG.weights.dxy, available: false,
          score: 0, reading: "Unavailable", sentence: "Dollar index data is unavailable, so it's left out of the score.",
        },
    us10y
      ? {
          id: "us10y", label: "10-year yield", group: "fundamental", weight: SIGNAL_CONFIG.weights.us10y, available: true,
          score: -clamp((us10y.change * 100) / SIGNAL_CONFIG.yieldFullBp, -1, 1),
          reading: yields.change, sentence: yields.detail,
        }
      : {
          id: "us10y", label: "10-year yield", group: "fundamental", weight: SIGNAL_CONFIG.weights.us10y, available: false,
          score: 0, reading: "Unavailable", sentence: "10-year yield data is unavailable, so it's left out of the score.",
        },
  ];
}

/** Weighted average of the available inputs, or null if none are available. */
export function weightedScore(components: SignalComponent[]): number | null {
  const used = components.filter((c) => c.available);
  const w = used.reduce((s, c) => s + c.weight, 0);
  return w === 0 ? null : used.reduce((s, c) => s + c.weight * c.score, 0) / w;
}

/* ------------------------------------------------------------------ */
/* Levels                                                              */
/* ------------------------------------------------------------------ */

interface Structure {
  price: number;
  /** Close of the last completed H1 candle: a stable reference that doesn't move tick by tick. */
  refClose: number;
  atrD: number;
  hourlySwings: { highs: SwingPoint[]; lows: SwingPoint[] };
  dailySwings: { highs: SwingPoint[]; lows: SwingPoint[] };
  ema50H?: number;
  ema50D?: number;
  weekHigh: number;
  weekLow: number;
}

/** Drop levels within `gap` of one already kept (input sorted nearest first). */
function dedupe(levels: Level[], gap: number): Level[] {
  const out: Level[] = [];
  for (const l of levels) if (!out.some((o) => Math.abs(o.price - l.price) < gap)) out.push(l);
  return out;
}

/**
 * One trade setup. For a long (a short mirrors it):
 *   entry zone  from the nearest swing low below price, up to 0.25×ATR wide
 *   stop        0.3×ATR below the zone, outside normal noise
 *   target 1    first resistance at least 1R away, else 1.5R
 *   target 2    next resistance at least 2R away, else 2.5R
 */
export function buildSetup(direction: Direction, st: Structure): Setup {
  const cfg = SIGNAL_CONFIG;
  const { price, atrD } = st;
  const d = direction === "long" ? 1 : -1;
  const side = direction === "long" ? "low" : "high";
  const maxDist = cfg.maxEntryDistanceAtr * atrD;

  // 1. Anchor: nearest swing on the entry side, else the 50-hour EMA, else half a day's range.
  const swingsOnSide = (direction === "long" ? st.hourlySwings.lows : st.hourlySwings.highs)
    .filter((p) => (price - p.price) * d > 0 && Math.abs(price - p.price) <= maxDist)
    .sort((a, b) => Math.abs(price - a.price) - Math.abs(price - b.price));
  let anchor: Level;
  if (swingsOnSide[0]) anchor = { price: swingsOnSide[0].price, label: `${fmtDay(swingsOnSide[0].time)} swing ${side}` };
  else if (finite(st.ema50H) && (price - st.ema50H) * d > 0 && Math.abs(price - st.ema50H) <= maxDist)
    anchor = { price: st.ema50H, label: "50-hour EMA" };
  else {
    // Measured from the last closed candle (or price, if it has already moved past it) so it holds still.
    const ref = direction === "long" ? Math.min(st.refClose, price) : Math.max(st.refClose, price);
    anchor = { price: ref - d * 0.5 * atrD, label: "half a day's range from price" };
  }

  // 2. Zone from the anchor toward price, built from structure alone so it only
  //    moves when a candle closes. Price may already be inside it ("in zone").
  const width = cfg.zoneWidthAtr * atrD;
  const near = Math.round(anchor.price + d * width);
  // Round the structural edge away from price, so a swing a few cents from price stays on the right side.
  const far = direction === "long" ? Math.floor(anchor.price) : Math.ceil(anchor.price);
  const zone = direction === "long" ? { low: far, high: near } : { low: near, high: far };
  const entry = (zone.low + zone.high) / 2;

  // 3. Stop beyond the far edge of the zone.
  const stop = direction === "long"
    ? Math.floor(zone.low - cfg.stopBufferAtr * atrD)
    : Math.ceil(zone.high + cfg.stopBufferAtr * atrD);
  const risk = Math.abs(entry - stop);

  // 4. Targets: resistance (long) or support (short) beyond price, nearest first.
  const fromStructure: Level[] = [
    ...(direction === "long" ? st.hourlySwings.highs : st.hourlySwings.lows).map((p) => ({ price: p.price, label: `${fmtDay(p.time)} swing ${direction === "long" ? "high" : "low"}` })),
    ...(direction === "long" ? st.dailySwings.highs : st.dailySwings.lows).map((p) => ({ price: p.price, label: `${fmtDay(p.time)} daily swing ${direction === "long" ? "high" : "low"}` })),
    direction === "long" ? { price: st.weekHigh, label: "7-day high" } : { price: st.weekLow, label: "7-day low" },
    ...(finite(st.ema50D) ? [{ price: st.ema50D, label: "50-day EMA" }] : []),
  ];
  const minGap = cfg.minTargetGapAtr * atrD;
  const beyond = dedupe(
    fromStructure
      .filter((l) => (l.price - price) * d >= minGap)
      .sort((a, b) => (a.price - b.price) * d),
    minGap,
  );
  const rFrom = (l: Level) => ((l.price - entry) * d) / risk;

  const tp1Structure = beyond.find((l) => rFrom(l) >= cfg.tp1MinR);
  const tp1Fallback = entry + d * Math.max(cfg.tp1FallbackR * risk, Math.abs(price - entry) + minGap);
  const tp1: Level = tp1Structure
    ? { price: Math.round(tp1Structure.price), label: tp1Structure.label }
    : { price: Math.round(tp1Fallback), label: `${cfg.tp1FallbackR}× the risk (no structure closer)` };

  const tp2Structure = beyond.find((l) => (l.price - tp1.price) * d >= minGap && rFrom(l) >= cfg.tp2MinR);
  const tp2Fallback = d > 0
    ? Math.max(entry + cfg.tp2FallbackR * risk, tp1.price + 2 * minGap)
    : Math.min(entry - cfg.tp2FallbackR * risk, tp1.price - 2 * minGap);
  const tp2: Level = tp2Structure
    ? { price: Math.round(tp2Structure.price), label: tp2Structure.label }
    : { price: Math.round(tp2Fallback), label: `${cfg.tp2FallbackR}× the risk (no structure closer)` };

  // 5. Where price could run with no stop: next structure beyond the stop.
  const pastStop = [
    ...(direction === "long" ? st.dailySwings.lows : st.dailySwings.highs).map((p) => ({ price: p.price, label: `${fmtDay(p.time)} daily swing ${side}` })),
    direction === "long" ? { price: st.weekLow, label: "7-day low" } : { price: st.weekHigh, label: "7-day high" },
  ]
    .filter((l) => (stop - l.price) * d > 0)
    .sort((a, b) => (b.price - a.price) * d);
  const noStop: Level = pastStop[0]
    ? { price: Math.round(pastStop[0].price), label: pastStop[0].label }
    : { price: Math.round(stop - d * atrD), label: "one daily range past the stop" };

  return { direction, zone, entry, stop, risk, anchor: { ...anchor, price: Math.round(anchor.price) }, tp1, tp2, noStop };
}

/* ------------------------------------------------------------------ */
/* Signal                                                              */
/* ------------------------------------------------------------------ */

export function generateSignal(input: SignalInput): FullSignal {
  const cfg = SIGNAL_CONFIG;
  const nowSec = input.now.getTime() / 1000;

  // 1. Spot-aligned candles; indicators use closed bars only so levels don't jitter mid-candle.
  const hourly = shiftCandles(input.hourly, input.shift);
  const daily = shiftCandles(input.daily, input.shift);
  const lastClose = hourly[hourly.length - 1].close;
  const price =
    input.spot !== undefined && Number.isFinite(input.spot) && Math.abs(input.spot - lastClose) <= lastClose * 0.02
      ? input.spot
      : lastClose;
  const hClosed = hourly.filter((c) => c.time + HOUR <= nowSec);
  const dClosed = daily.filter((c) => c.time + 24 * HOUR <= nowSec);
  const hCloses = hClosed.map((c) => c.close);
  const dCloses = dClosed.map((c) => c.close);

  const ema20H = last(ema(hCloses, 20));
  const ema50H = last(ema(hCloses, 50));
  const ema20D = last(ema(dCloses, 20));
  const ema50D = last(ema(dCloses, 50));
  const hist = macd(hCloses).hist;
  const rsiH4 = last(rsi(aggregateCandles(hClosed, 4).map((c) => c.close), 14));
  const atrH1 = last(atr(hClosed, 14));
  const atrDRaw = last(atr(dClosed, 14));
  // Fall back to scaled hourly ATR if daily history is short (~23 trading hours a day).
  const atrD = finite(atrDRaw) ? atrDRaw : finite(atrH1) ? atrH1 * Math.sqrt(23) : price * 0.015;
  const sigmaH = closeChangeStdev(hClosed);

  // 2–3. Score.
  const components: SignalComponent[] = [
    trendComponent("d1Trend", price, ema20D, ema50D),
    trendComponent("h1Trend", price, ema20H, ema50H),
    macdComponent(hist),
    rsiComponent(rsiH4),
    ...macroComponents(input.macro),
  ];
  const total = weightedScore(components) ?? 0;
  const technical = weightedScore(components.filter((c) => c.group === "technical"));
  const fundamental = weightedScore(components.filter((c) => c.group === "fundamental"));
  const recommendation = recommendationFor(total);
  const direction: Direction = total >= 0 ? "long" : "short";

  // 4. Levels for both sides.
  const recent = hClosed.length > 0 ? hClosed : hourly;
  const structure: Structure = {
    price,
    refClose: recent[recent.length - 1].close,
    atrD,
    hourlySwings: swings(recent, 3),
    dailySwings: swings(dClosed.slice(-90), 2),
    ema50H,
    ema50D,
    weekHigh: Math.max(...hourly.map((c) => c.high)),
    weekLow: Math.min(...hourly.map((c) => c.low)),
  };
  const long = buildSetup("long", structure);
  const short = buildSetup("short", structure);
  const plan = direction === "long" ? long : short;

  // Expected time to hit stop or target with no drift: a·b/σ² hours.
  const holdHours = finite(sigmaH) && sigmaH > 0 ? (plan.risk * Math.abs(plan.tp1.price - plan.entry)) / sigmaH ** 2 : NaN;
  const timeframe = !finite(holdHours)
    ? "H1 swing"
    : holdHours < 36
      ? `H1 swing, resolves in ~${Math.max(1, Math.round(holdHours))}h`
      : `H1 swing, resolves in ~${(Math.round((holdHours / 24) * 2) / 2).toString()} days`;

  // Scheduled risk.
  const scheduled = nextScheduledEvent(input.now);
  const nextEvent = scheduled
    ? { ...scheduled, expectedMove: `$${Math.round(0.5 * atrD)}–${Math.round(0.9 * atrD)}` }
    : null;
  const eventInWindow = eventRiskAt(nextEvent, input.now.getTime()) > 0;

  // Scenario models. The edge is the score scaled to at most ±10 odds points, signed by side.
  const edgeLong = cfg.maxEdge * total;
  const model = (s: Setup, edge: number): ScenarioModel => ({
    direction: s.direction,
    stop: s.stop,
    targets: [s.tp1.price, s.tp2.price],
    edge,
    noStopLevel: { price: s.noStop.price, label: s.noStop.label },
  });
  const zoneText = (s: Setup) => `${fmtLevel(s.zone.low)}–${fmtLevel(s.zone.high)}`;

  // 5. Evidence and narrative.
  const d1 = components[0];
  const trendKind: TrendKind = !d1.available
    ? "unclear"
    : d1.score > 0 ? "up" : d1.score < 0 ? "down" : finite(ema50D) && price > ema50D ? "recovering" : "pulling-back";
  const trendLabel = TREND_LABEL[trendKind];
  const fromLow = ((price - structure.weekLow) / structure.weekLow) * 100;
  const fromHigh = ((price - structure.weekHigh) / structure.weekHigh) * 100;
  const rangePart = fromLow >= -fromHigh
    ? `Up ${fromLow.toFixed(1)}% from the 7-day low`
    : `Down ${Math.abs(fromHigh).toFixed(1)}% from the 7-day high`;
  const emaSide = finite(ema50D) ? `, ${price >= ema50D ? "above" : "below"} the 50-day EMA` : "";
  const emaPart = finite(ema50D) ? `${emaSide} at ${fmtLevel(Math.round(ema50D))}` : "";

  const support = structure.hourlySwings.lows.filter((p) => p.price < price).sort((a, b) => b.price - a.price)[0];
  const resistance = structure.hourlySwings.highs.filter((p) => p.price > price).sort((a, b) => a.price - b.price)[0];
  const byId = Object.fromEntries(components.map((c) => [c.id, c])) as Record<SignalComponent["id"], SignalComponent>;
  const tech = (c: SignalComponent, name: string, timeframeLabel: string): TechnicalSignal => ({
    id: c.id, name, timeframe: timeframeLabel, value: c.reading, bias: c.available ? biasOf(c.score) : "neutral", detail: c.sentence,
  });
  const technicals: TechnicalSignal[] = [
    tech(byId.d1Trend, "Trend vs 50-day EMA", "D1"),
    tech(byId.h1Trend, "EMA 20 / 50", "H1"),
    tech(byId.macd, "MACD (12, 26, 9)", "H1"),
    tech(byId.rsi, "RSI (14)", "H4"),
    {
      id: "sr", name: "Support / resistance", timeframe: "H1",
      value: `${support ? fmtLevel(Math.round(support.price)) : "—"} / ${resistance ? fmtLevel(Math.round(resistance.price)) : "—"}`,
      bias: "neutral",
      detail: `Nearest swing low below price${support ? ` (${fmtDay(support.time)})` : " (none in 7 days)"} and swing high above it${resistance ? ` (${fmtDay(resistance.time)})` : " (none in 7 days)"}. The entry zones and targets are built from these.`,
    },
    {
      id: "atr", name: "ATR (14)", timeframe: "D1", value: `$${Math.round(atrD)}`, bias: "neutral",
      detail: `Gold's average daily range. Stops sit 0.3× this ($${Math.round(cfg.stopBufferAtr * atrD)}) beyond structure so ordinary noise doesn't trigger them.`,
    },
  ];

  const narrative = writeNarrative({
    recommendation, direction, total, technical, fundamental, components, price, atrD,
    plan, long, short, ema50D, nextEvent, eventInWindow,
    eventReleased: nextEvent !== null && Date.parse(nextEvent.time) <= input.now.getTime(),
    thresholds: { lean: cfg.lean, strong: cfg.strong, neutral: cfg.neutral },
  });

  return {
    access: "full",
    generatedAt: input.now.toISOString(),
    dataAsOf: {
      candles: input.candlesAsOf,
      macro: input.macro.indicators.dxy?.asOf ?? input.macro.indicators.us10y?.asOf ?? null,
    },
    priceBasis: { kind: input.shift !== 0 ? "spot" : "futures", shift: input.shift },
    price,
    score: { total, technical, fundamental, components, thresholds: { lean: cfg.lean, strong: cfg.strong } },
    market: {
      symbol: "XAU/USD",
      asOf: input.now.toISOString(),
      dailyAtr: Math.round(atrD),
      trend: {
        bias: biasOf(total),
        label: trendLabel,
        summary: `${rangePart}${emaPart}`,
        kind: trendKind,
        range: fromLow >= -fromHigh
          ? { from: "low", pct: Math.round(fromLow * 10) / 10 }
          : { from: "high", pct: Math.round(Math.abs(fromHigh) * 10) / 10 },
        ...(finite(ema50D) ? { ema50: { side: price >= ema50D ? "above" : "below", level: Math.round(ema50D) } } : {}),
      },
      nextEvent,
    },
    plan: {
      recommendation,
      direction,
      headline: narrative.headline,
      rationale: narrative.rationale,
      brief: narrative.brief,
      conviction: Math.round(Math.abs(total) * 100),
      timeframe,
      ...(finite(holdHours) ? { holdHours: Math.round(holdHours * 10) / 10 } : {}),
      entryZone: plan.zone,
      takeProfit: [plan.tp1.price, plan.tp2.price],
      stopLoss: plan.stop,
    },
    scenarios: {
      buyNow: model(long, edgeLong),
      sellNow: model(short, -edgeLong),
      // The "better entry" is the zone's midpoint, or the market if price is already past it.
      buyAlternative: { ...model(long, edgeLong), entry: Math.min(long.entry, price), label: `Buy in the ${zoneText(long)} zone` },
      sellAlternative: { ...model(short, -edgeLong), entry: Math.max(short.entry, price), label: `Sell in the ${zoneText(short)} zone` },
    },
    technicals,
    fundamentals: [
      dollarRow(input.macro.indicators.dxy, input.macro.errors.dxy),
      yieldRow(input.macro.indicators.us10y, input.macro.errors.us10y),
      eventRow(nextEvent, eventInWindow),
    ],
    reasoning: {
      summary: narrative.summary,
      sections: narrative.sections,
      flipConditions: narrative.flipConditions,
      model: "Rules engine v1",
      inputsUsed: components.filter((c) => c.available).length,
    },
    preview: { ...narrative.preview, trendSummary: `${rangePart}${emaSide}` },
  };
}
