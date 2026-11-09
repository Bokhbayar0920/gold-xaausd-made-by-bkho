/**
 * Shapes of the setup engine's answer (lib/signal/setups/engine.ts), shared
 * by the server and the dashboard.
 */
import type { ChartTimeframe } from "../../candles";

/**
 * The mechanical setups, by source:
 *   flag            Murphy ch. 6 / Bulkowski ch. 21 & 34: flag or pennant breakout, measure-rule target
 *   false-breakout  Lien, "Filtering False Breakouts": 20-bar high, shakeout, re-break; target 2x risk
 *   perfect-order   Lien, "Perfect Order": 10 > 20 > 50 > 100 > 200 SMAs, enter 5 bars later; target 2x risk
 *   spike-high1     Brooks ch. 2, 7: strong breakout spike, first pullback (High 1), measured-move target
 *   high2-ema       Brooks ch. 17, 25: two-legged pullback to the 20 EMA (High 2), leg 1 = leg 2 target
 */
export type SetupPattern = "flag" | "false-breakout" | "perfect-order" | "spike-high1" | "high2-ema";
export type SetupSide = "long" | "short";

export interface SetupLevels {
  /** Fill at the trigger bar's close, spread included. */
  entry: number;
  stopLoss: number;
  takeProfit: number;
  /** (target − entry) / (entry − stop), spread included. Always ≥ 2. */
  rewardToRisk: number;
}

export interface SetupInfo {
  /** Stable for the life of the setup: timeframe, pattern, side and trigger bar. */
  id: string;
  side: SetupSide;
  /** The trading chart the pattern formed on. */
  tf: ChartTimeframe;
  /** The higher chart that confirmed the trend. */
  directionTf: ChartTimeframe;
  pattern: SetupPattern;
  /** UTC ISO: when the trigger bar closed (the entry moment). */
  triggeredAt: string;
}

export interface ActiveSetup extends SetupInfo {
  levels: SetupLevels;
}

/** Why a trading chart has or hasn't a trend, for the Wait explanation. */
export interface SetupGate {
  tf: ChartTimeframe;
  directionTf: ChartTimeframe;
  /** The direction chart: ADX(14), whether it's rising, and which DI leads. */
  adx: number | null;
  adxRising: boolean;
  trend: "up" | "down" | "none";
  /** The trading chart's own ADX(14). */
  tradeAdx: number | null;
  /** False when this timeframe's candles couldn't be loaded. */
  data: boolean;
}

export interface SetupState {
  /** "active": one live setup. "wait": no trend strong enough, or no qualifying pattern. */
  status: "active" | "wait";
  setup: ActiveSetup | null;
  /** Setups from the lookback that already hit their stop or target, so a locked copy can be released. */
  closed: { id: string; outcome: "target" | "stop" }[];
  gates: SetupGate[];
  /** Assumed spread (dollars) inside every entry and R:R. */
  spread: number;
}

/** Signed-out view: the call stays, the levels go. */
export interface PreviewSetupState extends Omit<SetupState, "setup"> {
  setup: SetupInfo | null;
}
