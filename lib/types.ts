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

/** Which headline applies: evidence split, price at the zone, waiting for the zone, or a level-free preview. */
export type PlanStage = "split" | "at-zone" | "wait-zone" | "preview";

export interface TradePlan {
  recommendation: Recommendation;
  direction: Direction;
  headline: string;
  rationale: string;
  /** Headline and rationale as data, for bullet points and translation. */
  brief: { stage: PlanStage; points: PlanPoint[] };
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
