/**
 * Shapes of the multi-strategy layer (lib/signal/multi): the market regime, the strategy modules,
 * the standardized setup every module returns, and the decision. Shared by the server, the
 * dashboard and the backtester.
 */
import type { ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import type { SetupPattern, SetupSide } from "../setups/types";

export type StrategyId = "strict-trend" | "fvg" | "liquidity-sweep" | "asian-range" | "mean-reversion" | "volatility-expansion";
export const STRATEGY_IDS: readonly StrategyId[] = ["strict-trend", "fvg", "liquidity-sweep", "asian-range", "mean-reversion", "volatility-expansion"];

export type Regime = "trending" | "ranging" | "breakout" | "reversal" | "high-volatility" | "unclear";
export const REGIMES: readonly Regime[] = ["trending", "ranging", "breakout", "reversal", "high-volatility", "unclear"];

/** How a module's setup relates to the market: what it bets on. */
export type Variant = "trend" | "continuation" | "retest" | "reversal" | "breakout" | "expansion";

export type Bars = Partial<Record<ChartTimeframe, Candle[]>>;

/** One reason a setup is believed (or what confirmed it), in plain English. */
export interface Confirmation {
  /** A stable key for de-duplication: the same evidence never counts twice. */
  key: string;
  text: string;
  /** Another module's setup that agrees (supplementary confirmation), if any. */
  fromStrategy?: StrategyId;
}

/** How the trade would be managed after entry (used by the backtester; shown on the dashboard). */
export interface Management {
  /** Move the stop to the entry once price has gone this many R in favor (null: never). */
  breakEvenAtR: number | null;
  /** Close this share of the position at `partialAtR` R. */
  partialShare: number | null;
  partialAtR: number | null;
  /** Trail the stop this many ATR behind the best price, once break-even is reached (null: no trail). */
  trailAtr: number | null;
}

/** The standardized setup every strategy module returns. Prices are real (BUY and SELL alike). */
export interface StrategySetup {
  /** "<strategy>:<tf>:<variant>:<side>:<trigger bar open time>": stable for the life of the setup. */
  id: string;
  strategy: StrategyId;
  /** Display name, e.g. "Fair Value Gap". */
  name: string;
  variant: Variant;
  /** Strict Trend only: which of its five patterns. */
  pattern?: SetupPattern;
  side: SetupSide;
  direction: "BUY" | "SELL";
  /** The trading chart's regime when the trigger bar closed. */
  regime: Regime;
  /**
   * The regime's direction when it has one (1 up, −1 down): the trend's (TRENDING), the range exit's
   * (BREAKOUT), the new direction after a structure break (REVERSAL); else 0.
   */
  regimeDir: number;
  /** The daily chart's 50-EMA slope at the trigger (1 up, −1 down, 0 flat or unknown); see filters.ts. */
  dailyDir?: number;
  /** The regime reading's confidence on the trigger bar (regime.ts confidenceAt): a count of agreeing readings, not a probability. */
  regimeConfidence?: "high" | "medium" | "low";
  tf: ChartTimeframe;
  /** UTC ISO: the trigger bar's close (the entry moment). */
  triggeredAt: string;
  /** Unix seconds of the trigger bar's open (as in the id). */
  triggerBarTime: number;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  /** |entry − stop|, price units (spread included in the entry, like the Strict Trend engine). */
  risk: number;
  /** (target − entry) / risk, spread included. */
  rewardToRisk: number;
  /** The same after commission and slippage (lib/signal/multi/config.ts COSTS). */
  netRewardToRisk: number;
  /** The trigger bar's ATR(14), for volatility-adjusted management and filters. */
  atr: number;
  /** The trigger bar's high − low (an unusually large candle is filtered in high volatility). */
  triggerBarRange: number;
  confirmations: Confirmation[];
  /** What would prove the setup wrong, in words (the stop is its price form). */
  invalidation: string;
  explanation: string;
  /** Where the method comes from: book chapters, or "supplementary (SMC)" where it isn't from the books. */
  sources: string[];
  /** The zone or level the setup is built on (FVG bounds, swept level, Asian range...), for the chart. */
  zone?: { low: number; high: number; label: string };
  /**
   * Where the entry sits in the trading range found before the trigger, in the trade's favor: 0 at the
   * support for a BUY (the resistance for a SELL), 1 at the opposite edge. Absent when no range was found.
   * Range trades from the middle (no edge) are rejected (validate.ts).
   */
  rangePosition?: number;
  management: Management;
}

/** A setup with where it is in its life, from the scan that found it. */
export interface Candidate {
  setup: StrategySetup;
  /** Index of the trigger bar in the trading chart's bars. */
  index: number;
  /** Index of the first bar that touched the stop or target (Infinity: still running). */
  doneAt: number;
  outcome: "target" | "stop" | null;
}

/** Something a module tracks that's worth drawing even when it hasn't triggered. */
export interface Zone {
  strategy: StrategyId;
  tf: ChartTimeframe;
  kind: "fvg" | "liquidity" | "asian-range" | "range" | "compression";
  side: SetupSide | null;
  low: number;
  high: number;
  /** e.g. "untouched", "partially mitigated", "swept", "broken up", "false breakout". */
  state: string;
  /** Unix seconds: when the zone formed / when its state last changed. */
  since: number;
  label: string;
}

/** The regime of one chart and the readings behind it, at its last closed bar. */
export interface RegimeReading {
  tf: ChartTimeframe;
  regime: Regime;
  /** What the raw rules said on this bar (before the confirmation/hysteresis step). */
  raw: Regime;
  /** Closed bars the confirmed regime has held. */
  heldBars: number;
  adx: number | null;
  /** 50-EMA slope over the last 5 bars, in ATR per bar (sign = direction). */
  emaSlopeAtr: number | null;
  /** ATR(14) ÷ its median over the last 100 bars. */
  atrRatio: number | null;
  /** Bollinger bandwidth's percentile over the last 100 bars (0-100). */
  bandwidthPct: number | null;
  structure: "up" | "down" | "mixed" | null;
  /** The regime's direction, when it has one (see StrategySetup.regimeDir). */
  dir: number;
  /**
   * How many of the confirmed regime's own readings agree on this bar, and whether it held: a count of
   * conditions, NOT a probability. "high": at least 75% agree, held 3+ bars and the raw reading
   * agrees; "medium": at least half agree; else "low".
   */
  confidence: { level: "high" | "medium" | "low"; met: number; total: number; items: { text: string; ok: boolean }[] };
  reasons: string[];
  data: boolean;
}

/** Why a setup didn't make it into the decision. */
export interface Rejection {
  setup: StrategySetup;
  reasons: string[];
}

export interface ModuleStatus {
  strategy: StrategyId;
  name: string;
  /** Switched on in the configuration. */
  enabled: boolean;
  /** Its setups may be sent as Telegram / push alerts. */
  alerts: boolean;
  /** Which of its timeframes have a regime it may trade in right now. */
  eligibleTfs: ChartTimeframe[];
  /** "active": eligible somewhere now; "inactive": no chart's regime suits it; "disabled". */
  state: "active" | "inactive" | "disabled";
  note: string;
}

/**
 * A PRE-SIGNAL: a possible trade that is developing but not confirmed. Never a BUY or SELL by itself;
 * it becomes one only when a module's own entry rule triggers (status "confirmed"), and it's dropped
 * when its thesis breaks (status "invalidated"). Built from closed bars only (early.ts).
 */
export interface EarlySetup {
  /** "<kind>:<tf>:<side|both>:<bar time it formed>". */
  id: string;
  kind: "compression" | "range-edge" | "repeated-rejection" | "divergence" | "fvg-pending" | "asian-pending" | "structure-shift";
  tf: ChartTimeframe;
  /** The side it would trade; null when either breakout is possible (compression). */
  side: SetupSide | null;
  regime: Regime;
  status: "early" | "confirmed" | "invalidated";
  /** UTC ISO: when the conditions first appeared (a closed bar). */
  since: string;
  /** What has been seen so far (the evidence). */
  evidence: string[];
  /** What still has to happen for a confirmed setup, in words, with the level. */
  trigger: string;
  /** Price that would confirm it (the level a close must pass), when there is one. */
  triggerLevel: number | null;
  /** What ends it, in words, with the level. */
  invalidation: string;
  invalidationLevel: number | null;
  /** The module that would take the trade if it confirms. */
  strategy: StrategyId;
  /** When confirmed: the setup it became. */
  confirmedBy?: string;
}

/** The decision engine's own recent record (a replay of its decisions over the loaded bars). */
export interface GuardState {
  /** New signals are blocked (daily loss or losing streak). */
  blocked: boolean;
  reason: string | null;
  /** Realized R of the engine's signals that closed today (UTC). */
  todayR: number;
  /** Consecutive losing signals, most recent first. */
  lossStreak: number;
  limits: { maxDailyLossR: number; maxConsecutiveLosses: number };
}

/** A signal the engine gave that's still running, with its management state. */
export interface TrackedTrade {
  setup: StrategySetup;
  /** Price now, in R from the entry (positive = in profit). */
  currentR: number;
  /** Best excursion so far, in R. */
  maxR: number;
  /** Break-even reached (the stop can move to the entry). */
  breakEven: boolean;
  /** The trailing stop level when trailing applies, else null. */
  trailStop: number | null;
  /** Exit management (exits.ts, EXIT_PROFILE): the stop in force now (real price) and its phase. */
  stop?: number;
  phase?: "initial" | "breakeven" | "lock" | "trail";
  /** A management exit decided at the last closed bar ("take the profit now"), else null. */
  advice?: string | null;
  /** The exit profile in force. */
  profile?: string;
}

export interface MultiDecision {
  verdict: "BUY" | "SELL" | "WAIT";
  /** The setup the verdict comes from (the signal-triggering strategy). */
  selected: StrategySetup | null;
  /** Other valid setups agreeing with it (distinct evidence only). */
  supporting: StrategySetup[];
  /** Every valid, routed, running setup (alerts go from here). */
  signals: StrategySetup[];
  rejected: Rejection[];
  /** BUY and SELL setups that couldn't both be right. */
  conflicts: { buy: string[]; sell: string[]; resolution: string } | null;
  reasons: string[];
  /** Why the selected setup won, or why the decision is WAIT, as ordered criteria. */
  quality?: { tier: "A" | "B" | "C"; notes: string[] } | null;
}

/** A setup in the Free view: what fired and where, no prices, no confirmations (lib/signal/redact.ts). */
export type PublicSetup = Pick<StrategySetup, "id" | "strategy" | "name" | "variant" | "pattern" | "side" | "direction" | "regime" | "tf" | "triggeredAt"> & {
  /** How many confirmations it has (their text is Premium). */
  confirmationCount: number;
};

/** The multi-strategy view for Free: the regimes, the modules and the decision's direction, without any price. */
export interface PreviewMultiState {
  status: MultiState["status"];
  note?: string;
  generatedAt: string;
  locked: true;
  primary: Pick<RegimeReading, "tf" | "regime" | "heldBars" | "data"> | null;
  /** Each chart's regime name only (the readings behind it are the Premium timeframe breakdown). */
  regimes: Pick<RegimeReading, "tf" | "regime" | "data">[];
  modules: ModuleStatus[];
  /** What's being watched, without its prices. */
  zones: Omit<Zone, "low" | "high">[];
  decision: {
    verdict: MultiDecision["verdict"];
    selected: PublicSetup | null;
    supporting: PublicSetup[];
    signals: PublicSetup[];
    rejectedCount: number;
    conflict: boolean;
    reasons: string[];
  };
  /** PRE-SIGNALS without their levels. */
  watchlist: Omit<EarlySetup, "triggerLevel" | "invalidationLevel" | "trigger" | "invalidation">[];
  guard: Pick<GuardState, "blocked" | "reason">;
  /** How many of the engine's signals are running (their levels are Premium). */
  trackedCount: number;
  engine: EngineMode;
  live: boolean;
}

/** Which engine makes the dashboard's headline decision (lib/server/strategy-flags.ts DECISION_ENGINE). */
export type EngineMode = "multi" | "legacy";

/** The whole multi-strategy view at one moment. */
export interface MultiState {
  /** "ok": computed on MT5 data. "unavailable": no real-time MT5 data, so no signals (WAIT). */
  status: "ok" | "unavailable";
  note?: string;
  generatedAt: string;
  /** The regime shown as the headline (MULTI_CONFIG.primaryTf). */
  primary: RegimeReading | null;
  regimes: RegimeReading[];
  modules: ModuleStatus[];
  zones: Zone[];
  decision: MultiDecision;
  /** PRE-SIGNALS: developing, unconfirmed opportunities (never a BUY or SELL by themselves). */
  watchlist: EarlySetup[];
  /** The daily-loss / losing-streak guard over the engine's own recent signals. */
  guard: GuardState;
  /** The engine's signals still running, with break-even / trailing state. */
  tracked: TrackedTrade[];
  /** Which engine is primary on this server ("multi": this decision is the dashboard's headline). */
  engine: EngineMode;
  /** Shown as live rather than shadow mode (a label; the headline verdict stays the Strict Trend engine's, alerts follow the per-module alert flags). */
  live: boolean;
}
