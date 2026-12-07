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
}

export interface LiveSetupState {
  /** Spread (dollars) used in every entry and ratio. */
  spread: number;
  /** One answer per requested execution chart, highest timeframe first. */
  setups: LiveSetup[];
}
