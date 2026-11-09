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

/**
 * A setup whose pattern is in place and that triggers if the bar forming now closes inside
 * its entry zone, with every gate passing. Found by running the same detectors and gates on
 * hypothetical closes of that bar (engine.ts pendingSetups), so it matches the real trigger.
 */
export interface PendingSetup {
  /** The id the setup will have if it triggers on this bar (same format as ActiveSetup.id). */
  id: string;
  side: SetupSide;
  tf: ChartTimeframe;
  directionTf: ChartTimeframe;
  pattern: SetupPattern;
  /** UTC ISO: when the deciding bar closes. */
  closesAt: string;
  /**
   * Closes that trigger it, in price order away from the market: long `from` ≤ `to`, short
   * `from` ≥ `to`. Beyond `to` the reward drops under 2× the risk (or the pattern no longer
   * holds). `toOpen`: no such limit within the 3 ATR searched.
   */
  entryZone: { from: number; to: number; toOpen: boolean };
  /** Entry, stop and target for a close at `entryZone.from` (the stop and target barely move inside the zone). */
  levels: SetupLevels;
}

/** Signed-out view of a pending setup: what and when, no prices. */
export type PendingSetupInfo = Omit<PendingSetup, "entryZone" | "levels">;

export interface SetupState {
  /** "active": one live setup. "wait": no trend strong enough, or no qualifying pattern. */
  status: "active" | "wait";
  setup: ActiveSetup | null;
  /** Setups waiting for the forming bar's close (highest timeframe first, at most 6). */
  pending: PendingSetup[];
  /** Setups from the lookback that already hit their stop or target, so a locked copy can be released. */
  closed: { id: string; outcome: "target" | "stop" }[];
  gates: SetupGate[];
  /** Assumed spread (dollars) inside every entry and R:R. */
  spread: number;
}

/** Signed-out view: the call stays, the levels go. */
export interface PreviewSetupState extends Omit<SetupState, "setup" | "pending"> {
  setup: SetupInfo | null;
  pending: PendingSetupInfo[];
}
