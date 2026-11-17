/**
 * Shapes of the setup engine's answer (lib/signal/setups/engine.ts), shared
 * by the server and the dashboard.
 */
import type { ChartTimeframe } from "../../candles";
import type { Regime, StrategyId } from "../multi/types";

/**
 * The mechanical setups, by source:
 *   flag            Murphy ch. 6 / Bulkowski ch. 21 & 34: flag or pennant breakout, measure-rule target
 *   false-breakout  Lien, "Filtering False Breakouts": 20-bar high, shakeout, re-break; target 2x risk
 *   perfect-order   Lien, "Perfect Order": 10 > 20 > 50 > 100 > 200 SMAs, enter 5 bars later; target 2x risk
 *   spike-high1     Brooks ch. 2, 7: strong breakout spike, first pullback (High 1), measured-move target
 *   high2-ema       Brooks ch. 17, 25: two-legged pullback to the 20 EMA (High 2), leg 1 = leg 2 target
 * And, from the Active / Range-bound engine (range-engine.ts) only:
 *   range-bounce    Murphy ch. 4 (support and resistance), Brooks (trading ranges): a rejection
 *                   candle at a tested support (long) or resistance (short), target the other side
 * And, when the multi-regime engine is the headline, its other modules (lib/signal/multi):
 *   fvg, liquidity-sweep (supplementary SMC concepts), asian-range, mean-reversion, volatility-expansion
 */
export type SetupPattern =
  | "flag"
  | "false-breakout"
  | "perfect-order"
  | "spike-high1"
  | "high2-ema"
  | "range-bounce"
  // The multi-regime engine's other modules (lib/signal/multi), when it is the headline:
  | "fvg"
  | "liquidity-sweep"
  | "asian-range"
  | "mean-reversion"
  | "volatility-expansion";

/** The Strict Trend engine's own five patterns (the only ones its engine.ts produces). */
export const STRICT_PATTERNS: readonly SetupPattern[] = ["flag", "false-breakout", "perfect-order", "spike-high1", "high2-ema"];

/**
 * Range engine only: how many of its conditions line up, 0-100. A checklist score with
 * fixed points per item, NOT a measured probability of winning.
 */
export interface Confidence {
  score: number;
  parts: {
    key: "touches" | "adx" | "rejection" | "room" | "rsi" | "width";
    points: number;
    max: number;
    /** The reading behind the points: touches, ADX, close location in its bar %, R:R, RSI, width in ATR. */
    value: number;
  }[];
}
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

/** Multi-regime engine only: what the module saw and how the signal is doing (Premium; never in the Free view). */
export interface MultiSetupDetail {
  strategy: StrategyId;
  name: string;
  variant: string;
  regime: Regime;
  regimeConfidence?: "high" | "medium" | "low";
  /** Ordinal quality tier from explicit criteria (decide.ts), not a probability. */
  quality: "A" | "B" | "C";
  explanation: string;
  invalidation: string;
  confirmations: string[];
  /** Management state while the signal runs (book.ts trackTrade). */
  state: {
    currentR: number;
    maxR: number;
    breakEven: boolean;
    trailStop: number | null;
    /** Exit management (EXIT_PROFILE): the stop in force, its phase, and an exit decided at the last close. */
    stop?: number;
    phase?: "initial" | "breakeven" | "lock" | "trail";
    advice?: string | null;
  } | null;
}

export interface ActiveSetup extends SetupInfo {
  levels: SetupLevels;
  /** Range engine only. */
  confidence?: Confidence;
  /** Multi-regime engine only. */
  multi?: MultiSetupDetail;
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
  /**
   * Range engine only: the range found on this chart (null: none). Prices are null in the
   * signed-out preview.
   */
  range?: { support: number | null; resistance: number | null; supportTouches: number; resistanceTouches: number; widthAtr: number } | null;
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
  /** Range engine only: the price the bar's low (long) or high (short) has to reach first, and the score at `from`. */
  touch?: number;
  confidence?: Confidence;
}

/** Signed-out view of a pending setup: what and when, no prices. */
export type PendingSetupInfo = Omit<PendingSetup, "entryZone" | "levels" | "touch">;

export interface SetupState {
  /** Which engine answered; absent means Strict Trend (lib/signal/setups/engine.ts). "multi": the multi-regime engine. */
  strategy?: "trend" | "range" | "multi";
  /** "active": at least one live setup. "wait": no trend strong enough, or no qualifying pattern. */
  status: "active" | "wait";
  /** The setup the verdict shows: the highest timeframe's (the first of `active`). */
  setup: ActiveSetup | null;
  /**
   * Every setup running now, best first (lib/signal/setups/active.ts). A new setup is listed and
   * alerted while an older one is still open, instead of waiting for it to reach its stop or target.
   */
  active?: ActiveSetup[];
  /**
   * Every trading mode's setups (the same strategy), each once: what Active trades and Pending
   * setups list, filtered by style (lib/signal/styles.ts). `gates` covers every chart they use.
   */
  allModes?: { active: ActiveSetup[]; pending: PendingSetup[]; gates: SetupGate[] };
  /** Setups waiting for the forming bar's close (highest timeframe first, at most 6). */
  pending: PendingSetup[];
  /** Setups from the lookback that already hit their stop or target, so a locked copy can be released. */
  closed: { id: string; outcome: "target" | "stop" }[];
  gates: SetupGate[];
  /** Assumed spread (dollars) inside every entry and R:R. */
  spread: number;
}

/** Free view (signed out or a free account): the call stays, the levels and the per-chart readings go. */
export interface PreviewSetupState extends Omit<SetupState, "setup" | "pending" | "active" | "allModes"> {
  /** True when the per-timeframe gates were withheld (Free): `gates` is then empty. */
  gatesLocked?: boolean;
  setup: SetupInfo | null;
  pending: PendingSetupInfo[];
  active?: SetupInfo[];
  allModes?: { active: SetupInfo[]; pending: PendingSetupInfo[]; gates: SetupGate[] };
}
