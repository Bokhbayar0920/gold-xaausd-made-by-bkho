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

export type Regime = "trending" | "ranging" | "breakout" | "high-volatility" | "unclear";
export const REGIMES: readonly Regime[] = ["trending", "ranging", "breakout", "high-volatility", "unclear"];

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
  /** While that regime is TRENDING: its direction (1 up, −1 down); else 0. */
  regimeDir: number;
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
  live: boolean;
}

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
  /** Shown as live rather than shadow mode (a label; the headline verdict stays the Strict Trend engine's, alerts follow the per-module alert flags). */
  live: boolean;
}
