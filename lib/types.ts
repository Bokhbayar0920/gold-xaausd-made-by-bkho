/**
 * Data contract between the signal backend (/api/signal) and the dashboard.
 */

export type Recommendation = "strong_sell" | "sell" | "hold" | "buy" | "strong_buy";
export type Bias = "bullish" | "bearish" | "neutral";
export type Direction = "long" | "short";
export type RiskLevel = "low" | "medium" | "high" | "extreme";

/** OHLC candle; `time` is the candle open as UTC seconds. */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/**
 * The deterministic point score that drives the verdict, from −100 (all evidence
 * bearish for gold) to +100 (all bullish):
 *   technical up to 60   daily trend 15, hourly trend 10, MACD 7.5, RSI 7.5,
 *                        order blocks and liquidity sweeps 12, long-term EMAs 8
 *   fundamental up to 40 dollar index 20, 10-year yield 20
 * Missing inputs are left out and the rest rescaled. A scheduled release within
 * 48 hours then discounts the score by up to 30%: releases have no direction,
 * they make the same evidence less reliable.
 *
 * `percent` is the strength of the lean on a 50–100 scale: 50 + |points| / 2, where
 * 50 means no lean and 100 means every input is fully on one side. It is NOT a
 * calibrated probability of the price moving that way: a rules engine can't know that
 * until a track record backs it.
 */
export interface DirectionScore {
  direction: "bullish" | "bearish" | "neutral";
  /** 50–100: how strong the lean is (50 + |points| / 2). Not a share of the inputs, not odds. */
  percent: number;
  /** −100…+100 after the calendar discount. score.total = points / 100. */
  points: number;
  /** −100…+100 before the calendar discount. */
  rawPoints: number;
  /** Signed contributions to rawPoints (technicalPoints + fundamentalPoints = rawPoints). */
  technicalPoints: number;
  fundamentalPoints: number;
  /** The most each side can contribute with the data available now (60 and 40 when everything is live). */
  technicalMax: number;
  fundamentalMax: number;
  /** Share of the score removed for a release within 48 hours, 0–0.3. */
  calendarDiscount: number;
  /** The release behind the discount, if any (the heaviest one within 48 hours). */
  calendarEvent: { name: string; time: string } | null;
  /**
   * Each input's signed points and its maximum, on the same rescaled 100-point scale as
   * technicalPoints and fundamentalPoints, so rows always add up to the totals. Show these;
   * don't recompute weight × score in the UI (that ignores the rescaling).
   */
  inputs: { id: string; points: number; maxPoints: number; available: boolean }[];
}

/** Unmitigated H1 order blocks and liquidity sweeps within a daily range of price. */
export interface StructureTally {
  /** Below price: demand that could hold a dip (bullish). */
  bullish: { orderBlocks: number; sweeps: number };
  /** Above price: supply that could cap a rally (bearish). */
  bearish: { orderBlocks: number; sweeps: number };
}

/** A scheduled release, for the fundamental timeline. */
export interface UpcomingEvent {
  name: string;
  time: string; // ISO
  /** 0–1: how much it can move gold (Fed 0.9, CPI 0.8, payrolls 0.75). */
  riskWeight: number;
  /** Typical move, e.g. "$43–77". */
  expectedMove: string;
}

export interface MarketSnapshot {
  symbol: string;
  asOf: string; // ISO timestamp of the analysis run
  /** Average true range, $/oz. Used to judge how wide a stop is. */
  dailyAtr: number;
  trend: {
    bias: Bias;
    label: string; // e.g. "Recovering"
    summary: string; // one line for the ticker
    /** The same line as data, so the UI can phrase (and translate) it. */
    kind: TrendKind;
    range: { from: "low" | "high"; pct: number };
    /** Side of the 50-day EMA. `level` is removed from signed-out previews. */
    ema50?: { side: "above" | "below"; level?: number };
  };
  /** Next scheduled release from the calendar, or null if none is listed. */
  /** Every scheduled release in the next 7 days, soonest first (public calendar data). */
  upcomingEvents: UpcomingEvent[];
  nextEvent: {
    name: string;
    time: string; // ISO
    expectedMove: string; // e.g. "$34–61"
    /** 0–1. How much the event inflates risk for a position held through it. */
    riskWeight: number;
  } | null;
}

export type TrendKind = "up" | "down" | "recovering" | "pulling-back" | "unclear";

/**
 * One line of the verdict explanation, as data. The UI turns each into a
 * bullet in the reader's language. Signed-out previews only carry kinds
 * without price levels (no-trade-band, inputs-agree, event, sign-in).
 */
export type PlanPoint =
  | { kind: "no-trade-band"; score: number; band: number }
  | { kind: "inputs-agree"; score: number; agree: number; total: number; direction: Direction }
  | { kind: "watch"; direction: Direction; low: number; high: number }
  | { kind: "stop"; price: number; distance: number }
  | { kind: "target"; price: number; distance: number; rr: number }
  | { kind: "to-zone"; distance: number; direction: Direction }
  | { kind: "trade-now"; risk: number; reward: number; rr: number }
  | { kind: "wait-zone"; rr: number }
  | { kind: "event"; name: string; time: string; move: string; released: boolean }
  | { kind: "sign-in"; hold: boolean };

/* ── Agent analysis: how the entry zone, its timing and its risk were decided ── */

export type Timeframe = "M5" | "M15" | "M30" | "H1" | "H4" | "D1";
export type Session = "asia" | "london" | "new-york";

/** What a zone is built on. */
export type ZoneSourceKind = "swing" | "order-block" | "liquidity-sweep" | "ema" | "day-level" | "session-level" | "fallback";

export interface ZoneSource {
  kind: ZoneSourceKind;
  /** Chart timeframe it was found on. */
  tf?: Timeframe;
  /** Price range the source covers (a single level has low = high). Removed from previews. */
  low?: number;
  high?: number;
  /** When it formed (UNIX seconds), for "Nov 5 swing low" style labels. */
  time?: number;
  /** EMA period, for kind "ema". */
  period?: number;
  /** Which session's high or low, for kind "session-level". */
  session?: Session;
  /** Today's or yesterday's high or low, for kind "day-level". */
  day?: "today" | "previous";
}

/** Technical agent: where to enter. */
export interface TechnicalAnalysis {
  /** The chart timeframe the zone was built on (M5 scalp, M30 day trade, H4 swing, or a fallback). */
  entryTf: Timeframe;
  /** Everything that lines up inside the zone, strongest first. */
  sources: ZoneSource[];
  /** 0–1: how much structure agrees on this zone (one weak level ≈ 0.2, three strong ones ≈ 1). */
  confluence: number;
  /** Where price is relative to the zone. */
  position: "waiting" | "in-zone" | "past-zone";
  /** Dollars price still has to travel to reach the zone (0 inside it). Removed from previews. */
  distance?: number;
}

/** One fundamental observation. Every kind is level-free, so previews keep them all. */
export type FundamentalPoint =
  | { kind: "event-ahead"; name: string; time: string; hoursAway: number; move: string }
  | { kind: "event-released"; name: string; move: string }
  | { kind: "dollar"; effect: "tailwind" | "headwind" | "flat"; changePct: number; window: "day" | "20d" }
  | { kind: "yields"; effect: "tailwind" | "headwind" | "flat"; changeBp: number; window: "day" | "20d" }
  | { kind: "macro-unavailable" };

/** Fundamental agent: does the macro picture support the trade, and is waiting for the zone the safer timing? */
export interface FundamentalAnalysis {
  /** Which macro view the mode uses: none (scalp), today's moves (day trade) or the 20-day trend (swing). */
  macro: "ignored" | "daily" | "trend";
  stance: "supports" | "mixed" | "against";
  points: FundamentalPoint[];
  /** True when a scheduled release lands within the mode's horizon: a reason not to enter early. */
  eventAhead: boolean;
  /** That horizon, in hours (4 scalp, 24 day trade, 120 swing). */
  horizonHours: number;
}

/** Risk agent: stop and targets from the zone, and how waiting compares with entering now. */
export interface RiskAnalysis {
  /** Reward to risk from the zone's midpoint to target 1 and target 2. Always at least 2 and 3. */
  rrZone: [number, number];
  /** Reward to risk to target 1 if entered at the current price instead (null once price is past the zone). */
  rrNow: number | null;
  /** The minimum reward to risk the agent accepts to target 1. */
  minRR: number;
  /** Stop distance from the zone's midpoint, in $ per ounce. Removed from previews. */
  riskPerOz?: number;
  /**
   * Recommended position size for the user's account, when they gave a balance and a
   * risk %. Removed from previews: with the risk % it would reveal the stop distance.
   */
  sizing?: PositionSizing;
}

/** The user's sizing inputs, sent with each signal request (never stored on the server). */
export interface SizingInput {
  /** Account balance in US dollars. */
  balance: number;
  /** Share of the balance to risk on one trade, in percent (1 = 1%). */
  riskPercent: number;
}

/**
 * Position size for one XAU/USD trade entered at the zone's midpoint, so that
 * hitting the stop loses at most `riskPercent` of the balance.
 *   risk amount   = balance × riskPercent / 100
 *   risk per lot  = stop distance ($/oz) × 100 oz
 *   lots          = risk amount / risk per lot, rounded DOWN to 0.01
 * Rounding down never risks more than the chosen %. Below 0.01 lot (the
 * broker minimum), it returns 0.01 with `highRisk`: even the smallest
 * position risks more than the budget.
 */
export interface PositionSizing extends SizingInput {
  /** Dollars the user is willing to lose on this trade. */
  riskAmount: number;
  /** Stop distance from the zone's midpoint, $ per ounce. */
  stopDistance: number;
  /** Dollars lost at the stop per 1.00 standard lot (100 oz). */
  riskPerLot: number;
  /** Recommended size in lots (2 decimals, at least 0.01). */
  lots: number;
  /** What the recommended size actually risks at the stop, in $ and % of the balance. */
  actualRisk: number;
  actualRiskPercent: number;
  /** Even 0.01 lot risks more than the budget. */
  highRisk: boolean;
  /** The budget called for more than MAX_LOTS (100); the size is held at that cap. */
  capped: boolean;
}

export interface AgentAnalysis {
  technical: TechnicalAnalysis;
  fundamental: FundamentalAnalysis;
  risk: RiskAnalysis;
}

/** Which headline applies: evidence split, price at the zone, waiting for the zone, or a level-free preview. */
export type PlanStage = "split" | "at-zone" | "wait-zone" | "preview";

export interface TradePlan {
  recommendation: Recommendation;
  direction: Direction;
  headline: string;
  rationale: string;
  /** Headline and rationale as data, for bullet points and translation. */
  brief: { stage: PlanStage; points: PlanPoint[] };
  /** The three agents' reports behind the entry zone, stop and targets. */
  analysis: AgentAnalysis;
  conviction: number; // 0–100
  timeframe: string;
  /** Expected hours to reach the stop or target 1. Removed from previews. */
  holdHours?: number;
  entryZone: { low: number; high: number };
  takeProfit: [number, number];
  stopLoss: number;
}

/**
 * One hypothetical trade. The odds are recomputed from the live price on
 * every tick (lib/risk.ts): a no-edge baseline from the stop and target
 * distances, plus `edge`, the tilt the signal score earns.
 */
export interface ScenarioModel {
  direction: Direction;
  stop: number;
  targets: [number, number];
  /** Added to the baseline odds of hitting target 1 first, e.g. 0.03 = +3 points. */
  edge: number;
  /** Where price could plausibly run with no stop in place. */
  noStopLevel: { price: number; label: string };
}

export interface ScenarioSet {
  buyNow: ScenarioModel;
  sellNow: ScenarioModel;
  /** The better-priced alternative to each at-market trade. */
  buyAlternative: ScenarioModel & { entry: number; label: string };
  sellAlternative: ScenarioModel & { entry: number; label: string };
}

export interface TechnicalSignal {
  id: string;
  name: string;
  timeframe: string;
  value: string;
  bias: Bias;
  detail: string;
}

export interface MacroDriver {
  id: "dxy" | "fed" | "yields" | "geo" | "flows" | "event";
  name: string;
  value: string;
  change: string;
  effect: "supports" | "weighs" | "mixed";
  weight: "high" | "medium" | "low";
  detail: string;
}

export interface Reasoning {
  summary: string;
  /** `requiresSignIn` marks sections that quote exact levels; previews leave them out. */
  sections: { title: string; body: string; requiresSignIn?: boolean }[];
  flipConditions: string[];
  model: string;
  inputsUsed: number;
}
