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
 *   4. Three agents build a long and a short setup; the plan uses the side
 *      the score leans to:
 *        Technical   (agents/technical.ts)   the entry zone, from swings,
 *                                            order blocks and liquidity sweeps
 *        Risk        (agents/risk.ts)        stop and targets from that zone,
 *                                            at least 2:1 to target 1
 *        Fundamental (agents/fundamental.ts) whether macro and upcoming
 *                                            releases support waiting for it
 *   5. Write the evidence and the narrative from the same numbers.
 */
import { aggregateCandles, shiftCandles } from "../candles";
import { fmtLevel, fmtSigned } from "../format";
import { dollarRow, eventRow, yieldRow } from "../macro";
import type { FullSignal, SignalComponent } from "../market-api";
import { EVENT_HORIZON_HOURS, eventRiskAt } from "../risk";
import type { MacroSnapshot } from "../server/market-data";
import type { Bias, Candle, Direction, Recommendation, RiskAnalysis, ScenarioModel, SizingInput, TechnicalSignal, TrendKind } from "../types";
import { assessFundamentals } from "./agents/fundamental";
import { planRisk, type Level } from "./agents/risk";
import { BAR_SECONDS, findEntryZone, zonePosition, type TechnicalZone } from "./agents/technical";
import { DEFAULT_MODE, type TradingMode } from "./modes";
import { buildModeStructure, type ModeStructure } from "./structure";
import { nextScheduledEvent, upcomingEvents } from "./calendar";
import { directionScore, emaLongComponent, MAX_CALENDAR_DISCOUNT, SCORE_WEIGHTS, structureComponent } from "./scoring";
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
  /** Points per input (see lib/signal/scoring.ts): technical 60, fundamental 40. */
  weights: SCORE_WEIGHTS,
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
  // Entry zone, stop and target settings are per trading mode: MODE_PROFILES in modes.ts.
} as const;

export interface SignalInput {
  /** Scalp, day trade or swing (default: day trade). Changes the levels, not the verdict. */
  mode?: TradingMode;
  /** H1 candles (futures), oldest first, may include the forming bar. */
  hourly: Candle[];
  /** Lower and longer timeframes for the modes (futures, oldest first). Missing ones degrade gracefully. */
  m5?: Candle[];
  m15?: Candle[];
  m30?: Candle[];
  /** About 60 days of H1, for swing mode's H4 structure. */
  hourlyLong?: Candle[];
  /** The user's balance and risk %: the risk agent adds a lot size. */
  sizing?: SizingInput | null;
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

export type { Level };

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
  /** The technical agent's zone and what it's built on. */
  technical: TechnicalZone;
  /** The risk agent's ratios. */
  riskAnalysis: RiskAnalysis;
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

/** One trade setup: the technical agent picks the zone, the risk agent builds stop and targets from it. */
export function buildSetup(direction: Direction, st: ModeStructure, price: number, sizing?: SizingInput | null): Setup {
  const technical = findEntryZone({
    direction,
    price,
    refClose: st.refClose,
    unit: st.unit,
    profile: st.profile.technical,
    entryTf: st.entryTf,
    entryBars: st.entryBars,
    entryAtr: st.entryAtr,
    swings: st.swings,
    ranges: st.ranges,
    emas: st.emas,
  });
  const risk = planRisk({ direction, price, zone: technical.zone, unit: st.unit, profile: st.profile.risk, levels: st.levels, sizing });
  return {
    direction,
    zone: technical.zone,
    entry: risk.entry,
    stop: risk.stop,
    risk: risk.risk,
    anchor: technical.anchor,
    tp1: risk.tp1,
    tp2: risk.tp2,
    noStop: risk.noStop,
    technical,
    riskAnalysis: risk.analysis,
  };
}

const MODE_LABEL: Record<TradingMode, string> = { scalp: "Scalp", day: "Day trade", swing: "Swing" };

/** "~40m", "~6h", "~2.5 days" */
function holdText(hours: number): string {
  if (hours < 1) return `~${Math.max(5, Math.round((hours * 60) / 5) * 5)}m`;
  if (hours < 36) return `~${Math.round(hours)}h`;
  return `~${Math.round((hours / 24) * 2) / 2} days`;
}

/* ------------------------------------------------------------------ */
/* Signal                                                              */
/* ------------------------------------------------------------------ */

/** Everything but the trade decision, which the setup engine adds (lib/server/signal-service.ts). */
/** The score engine's part of the signal: the setups and the data source are added by lib/server/signal-service.ts. */
export type EngineSignal = Omit<FullSignal, "setups" | "dataSource" | "dataNote">;

export function generateSignal(input: SignalInput): EngineSignal {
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
  const mode = input.mode ?? DEFAULT_MODE;

  // 2–3. Score.
  const components: SignalComponent[] = [
    trendComponent("d1Trend", price, ema20D, ema50D),
    trendComponent("h1Trend", price, ema20H, ema50H),
    macdComponent(hist),
    rsiComponent(rsiH4),
  ];
  // Structure (order blocks, sweeps) on H1 and the long-term EMAs: the same in every mode, so the verdict is too.
  const structureScore = structureComponent(hClosed, price, atrD, finite(atrH1) ? atrH1 : atrD / Math.sqrt(23));
  const emaLong = emaLongComponent(price, dCloses);
  components.push(structureScore.component, emaLong.component, ...macroComponents(input.macro));

  // Scheduled risk. A release within 48 hours discounts the score: it makes the evidence less reliable.
  const scheduled = nextScheduledEvent(input.now);
  const nextEvent = scheduled
    ? { ...scheduled, expectedMove: `$${Math.round(0.5 * atrD)}–${Math.round(0.9 * atrD)}` }
    : null;
  const eventInWindow = eventRiskAt(nextEvent, input.now.getTime()) > 0;
  // The discount follows the heaviest release in the 48-hour window (a Fed decision right
  // after CPI counts as the Fed), not just the next one.
  const windowEvents = upcomingEvents(input.now, EVENT_HORIZON_HOURS * 3_600_000);
  const heaviest = windowEvents.reduce<(typeof windowEvents)[number] | null>((m, e) => (!m || e.riskWeight > m.riskWeight ? e : m), null);
  const calendarDiscount = MAX_CALENDAR_DISCOUNT * (heaviest?.riskWeight ?? 0);

  const rawTotal = weightedScore(components) ?? 0;
  const total = rawTotal * (1 - calendarDiscount);
  const directionView = directionScore(
    components,
    rawTotal,
    { discount: calendarDiscount, event: heaviest ? { name: heaviest.name, time: heaviest.time } : null },
    cfg.lean,
  );
  const technical = weightedScore(components.filter((c) => c.group === "technical"));
  const fundamental = weightedScore(components.filter((c) => c.group === "fundamental"));
  const recommendation = recommendationFor(total);
  const direction: Direction = total >= 0 ? "long" : "short";

  // 4. Levels for both sides, at the trading mode's scale.
  const recent = hClosed.length > 0 ? hClosed : hourly;
  const shift = (bars?: Candle[]) => (bars ? shiftCandles(bars, input.shift) : undefined);
  const ms = buildModeStructure(mode, {
    nowSec,
    hourly,
    daily,
    m5: shift(input.m5),
    m15: shift(input.m15),
    m30: shift(input.m30),
    hourlyLong: shift(input.hourlyLong),
    atrD,
  });
  const long = buildSetup("long", ms, price, input.sizing);
  const short = buildSetup("short", ms, price, input.sizing);
  const plan = direction === "long" ? long : short;
  const weekHigh = Math.max(...hourly.map((c) => c.high));
  const weekLow = Math.min(...hourly.map((c) => c.low));
  const hourlySwings = swings(recent, 3);

  // Expected time to reach stop or target 1 with no drift: a·b/σ² bars of the entry timeframe.
  const barHours = BAR_SECONDS[ms.entryTf] / 3600;
  const holdHours =
    finite(ms.sigma) && ms.sigma > 0 ? ((plan.risk * Math.abs(plan.tp1.price - plan.entry)) / ms.sigma ** 2) * barHours : NaN;
  const timeframe = `${MODE_LABEL[mode]} (${ms.entryTf})${finite(holdHours) ? `, resolves in ${holdText(holdHours)}` : ""}`;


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
  const fromLow = ((price - weekLow) / weekLow) * 100;
  const fromHigh = ((price - weekHigh) / weekHigh) * 100;
  const rangePart = fromLow >= -fromHigh
    ? `Up ${fromLow.toFixed(1)}% from the 7-day low`
    : `Down ${Math.abs(fromHigh).toFixed(1)}% from the 7-day high`;
  const emaSide = finite(ema50D) ? `, ${price >= ema50D ? "above" : "below"} the 50-day EMA` : "";
  const emaPart = finite(ema50D) ? `${emaSide} at ${fmtLevel(Math.round(ema50D))}` : "";

  const support = hourlySwings.lows.filter((p) => p.price < price).sort((a, b) => b.price - a.price)[0];
  const resistance = hourlySwings.highs.filter((p) => p.price > price).sort((a, b) => a.price - b.price)[0];
  const byId = Object.fromEntries(components.map((c) => [c.id, c])) as Record<SignalComponent["id"], SignalComponent>;
  const tech = (c: SignalComponent, name: string, timeframeLabel: string): TechnicalSignal => ({
    id: c.id, name, timeframe: timeframeLabel, value: c.reading, bias: c.available ? biasOf(c.score) : "neutral", detail: c.sentence,
  });
  const technicals: TechnicalSignal[] = [
    tech(byId.d1Trend, "Trend vs 50-day EMA", "D1"),
    tech(byId.h1Trend, "EMA 20 / 50", "H1"),
    tech(byId.macd, "MACD (12, 26, 9)", "H1"),
    tech(byId.rsi, "RSI (14)", "H4"),
    tech(byId.structure, "Order blocks & sweeps", "H1"),
    tech(byId.emaLong, "100 / 200-day EMA", "D1"),
    {
      id: "sr", name: "Support / resistance", timeframe: "H1",
      value: `${support ? fmtLevel(Math.round(support.price)) : "—"} / ${resistance ? fmtLevel(Math.round(resistance.price)) : "—"}`,
      bias: "neutral",
      detail: `Nearest swing low below price${support ? ` (${fmtDay(support.time)})` : " (none in 7 days)"} and swing high above it${resistance ? ` (${fmtDay(resistance.time)})` : " (none in 7 days)"}. The entry zones and targets are built from these.`,
    },
    {
      id: "atr", name: "ATR (14)", timeframe: "D1", value: `$${Math.round(atrD)}`, bias: "neutral",
      detail: `Gold's average daily range. In ${MODE_LABEL[mode].toLowerCase()} mode, stops sit ${ms.profile.risk.stopBuffer}× the ${ms.profile.unitTf === "M15" ? "15-minute" : "daily"} ATR ($${Math.round(ms.profile.risk.stopBuffer * ms.unit * 100) / 100}) beyond structure so ordinary noise doesn't trigger them.`,
    },
  ];

  // The fundamental agent reviews the chosen side's zone and timing.
  const fundamentalView = assessFundamentals({
    direction,
    profile: ms.profile.fundamental,
    dxy: input.macro.indicators.dxy,
    us10y: input.macro.indicators.us10y,
    trend: input.macro.trend,
    now: input.now,
    atrD,
  });
  const { position, distance } = zonePosition(direction, price, plan.zone);

  const narrative = writeNarrative({
    recommendation, direction, total, technical, fundamental, components, price, atrD,
    unit: ms.unit,
    stopNote: `${ms.profile.risk.stopBuffer}× the ${ms.profile.unitTf === "M15" ? "15-minute" : "daily"} ATR of $${ms.unit < 20 ? ms.unit.toFixed(2) : Math.round(ms.unit)}`,
    plan, long, short, ema50D, nextEvent, eventInWindow,
    eventReleased: nextEvent !== null && Date.parse(nextEvent.time) <= input.now.getTime(),
    thresholds: { lean: cfg.lean, strong: cfg.strong, neutral: cfg.neutral },
  });

  return {
    access: "full",
    mode,
    generatedAt: input.now.toISOString(),
    dataAsOf: {
      candles: input.candlesAsOf,
      macro: input.macro.indicators.dxy?.asOf ?? input.macro.indicators.us10y?.asOf ?? null,
    },
    priceBasis: { kind: input.shift !== 0 ? "spot" : "futures", shift: input.shift },
    price,
    score: {
      total,
      technical,
      fundamental,
      components,
      thresholds: { lean: cfg.lean, strong: cfg.strong, neutral: cfg.neutral },
      direction: directionView,
      structure: structureScore.tally,
      emas: emaLong.sides,
    },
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
      upcomingEvents: upcomingEvents(input.now, 7 * 24 * 3_600_000).map((e) => ({
        name: e.name,
        time: e.time,
        riskWeight: e.riskWeight,
        expectedMove: `$${Math.round(0.5 * atrD)}–${Math.round(0.9 * atrD)}`,
      })),
    },
    plan: {
      recommendation,
      direction,
      headline: narrative.headline,
      rationale: narrative.rationale,
      brief: narrative.brief,
      analysis: {
        technical: { entryTf: ms.entryTf, sources: plan.technical.sources, confluence: plan.technical.confluence, position, distance },
        fundamental: fundamentalView,
        risk: plan.riskAnalysis,
      },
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
