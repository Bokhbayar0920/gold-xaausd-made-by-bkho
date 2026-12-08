/**
 * Shapes of the live setup engine (lib/signal/live/engine.ts). Shared by the server and the dashboard.
 * The older Strict Trend / Range engines (lib/signal/setups) keep their own types: they are frozen by
 * hash for the offline research (research/src/dataset.mts) and are not changed by this engine.
 */
import type { ChartTimeframe } from "../../candles";

export type LiveDirection = "BUY" | "SELL" | "WAIT";
export type LiveSetupType = "trend-pullback" | "compression-breakout" | "liquidity-sweep";
export type Trend = "up" | "down" | "none";

export interface MtfAlignment {
  /** The higher (bias) chart; 1W is its own bias chart. */
  htf: ChartTimeframe;
  htfTrend: Trend;
  /** Higher-chart ADX(14) at the decision time (null: not enough history). */
  htfAdx: number | null;
  /** Higher-chart swing structure: higher highs and lows ("up"), lower ones ("down"), or mixed. */
  htfStructure: Trend;
  /** Execution-chart trend by the same EMA rule. */
  ltfTrend: Trend;
  /** True when the setup direction agrees with the higher chart. */
  aligned: boolean;
}

export interface KeyLevel {
  label: string;
  price: number;
}

/** A point on the chart: `time` is a bar open time (UTC seconds), `price` is real (not mirrored) price. */
export interface ExplainPoint {
  time: number;
  price: number;
}

/**
 * A shape the detector itself measured, ready to draw. `points` run in strictly increasing time, so each
 * is one line on the chart: the impulse and pullback legs, a compression box edge, a swept low.
 */
export interface ExplainShape {
  role: "pullback-leg" | "box-high" | "box-low" | "swept-level";
  points: ExplainPoint[];
}

/** A labelled point the decision relied on (a pivot, the sweep extreme, the pullback low, the trigger bar). */
export interface ExplainMark extends ExplainPoint {
  kind: "trigger" | "pivot-high" | "pivot-low" | "sweep" | "pullback-low" | "impulse-high";
  /** Pivots: "HH" | "LH" | "HL" | "LL" against the pivot before it; null otherwise. */
  tag: "HH" | "LH" | "HL" | "LL" | null;
  /** Pivots only: seconds the bias bar spans, so the chart can find the exact bar inside it that made the pivot. */
  span?: number;
}

/** Numbers behind the call, for the plain-language "why" (the dashboard words them in its own language). */
export interface ExplainMetrics {
  /** trend-pullback: retracement of the last impulse, percent. */
  pullbackPct: number | null;
  /** compression-breakout: box height in ATR (execution chart). */
  boxAtr: number | null;
  /** Execution-chart ATR(14) at the trigger bar. */
  atr: number;
  /** Stop distance beyond the structure (spread + buffer), dollars. */
  stopBuffer: number;
  /** Entry - stop, dollars (always positive). */
  risk: number;
  /** Execution-chart ADX(14) at the trigger bar (null: not enough history). */
  adx: number | null;
}

/**
 * What the engine measured, so the chart can show WHY it answered as it did. Everything here is an input
 * the rules actually used (EMAs, the bias chart's ADX and swing pivots, the detector's own geometry); the
 * chart draws nothing the engine did not compute. Descriptive only: it explains the rule, it does not
 * measure edge.
 */
export interface SetupExplain {
  /** Open time of the trigger bar. */
  triggerTime: number;
  shapes: ExplainShape[];
  marks: ExplainMark[];
  /** 20 / 50 EMA over the recent closed bars of the execution chart. */
  ema20: { time: number; value: number }[];
  ema50: { time: number; value: number }[];
  /** The bias chart's ADX(14) (the gate: >= 20), one value per execution bar (last closed bias bar). */
  htfAdx: { time: number; value: number }[];
  metrics: ExplainMetrics;
}

/** One execution chart's answer. Levels are present only when direction is BUY or SELL. */
export interface LiveSetup {
  /** Stable for the setup's life: timeframe, type, side and trigger bar open time. Null while waiting. */
  id: string | null;
  tf: ChartTimeframe;
  direction: LiveDirection;
  setupType: LiveSetupType | null;
  /** Checklist score 0-100 (points per condition met). NOT a measured probability of winning. */
  confidence: number;
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  /** (takeProfit - entry) / (entry - stopLoss), spread included. Always >= 2 on BUY/SELL. */
  rewardToRisk: number | null;
  /** A close beyond this ends the setup (the structure it relied on has failed). */
  invalidationLevel: number | null;
  keyLevels: KeyLevel[];
  mtfAlignment: MtfAlignment;
  /** UTC ISO of the trigger bar's close. */
  triggeredAt: string | null;
  /** Short reasons, citing the structure (or why it waits). */
  reasoning: string[];
  /** The measurements behind a BUY/SELL, for the chart overlay. Absent while waiting; Premium only. */
  explain?: SetupExplain;
}

export interface LiveSetupState {
  /** Spread (dollars) used in every entry and ratio. */
  spread: number;
  /** One answer per requested execution chart, highest timeframe first. */
  setups: LiveSetup[];
}
