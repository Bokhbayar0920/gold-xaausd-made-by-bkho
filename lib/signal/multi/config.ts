/**
 * Every tunable of the multi-strategy layer in one place: which modules run, their parameters,
 * the regime thresholds, the routing table, costs and validation rules.
 *
 * Enabling / disabling: `enabled` switches a module off entirely (no scan, nothing shown);
 * `alerts` lets its validated setups go out as Telegram / push alerts. `MULTI_CONFIG.live` marks
 * the multi-strategy panel as live (a label only: the headline verdict stays the Strict Trend
 * engine's; making it the headline would be a separate, deliberate change). The server also reads the
 * environment (lib/server/strategy-flags.ts): STRATEGIES_DISABLED, STRATEGY_ALERTS, MULTI_LIVE.
 *
 * Defaults: the five new strategies run in SHADOW mode (shown on the dashboard and testable, but
 * not alerted and not the headline verdict) until they have out-of-sample results. The Strict
 * Trend engine keeps its own verdict and alerts exactly as before.
 *
 * Numbers that come from a book say so; the rest are my rules for turning a written method into
 * something a computer can check, chosen before any backtest (none of them was fitted to data).
 */
import type { ChartTimeframe } from "../../candles";
import type { EngineMode, Regime, StrategyId, Variant } from "./types";

export interface ModuleConfig {
  enabled: boolean;
  alerts: boolean;
  timeframes: ChartTimeframe[];
  /** Minimum reward-to-risk after spread (the app-wide floor is 2, like the Strict Trend engine and alerts). */
  minRewardToRisk: number;
}

export const MODULES: Record<StrategyId, ModuleConfig> = {
  // The existing engine, unchanged (lib/signal/setups/engine.ts), seen through an adapter.
  "strict-trend": { enabled: true, alerts: false, timeframes: ["1m", "5m", "15m", "30m", "1H", "4H", "1D"], minRewardToRisk: 2 },
  fvg: { enabled: true, alerts: false, timeframes: ["5m", "15m", "30m", "1H"], minRewardToRisk: 2 },
  "liquidity-sweep": { enabled: true, alerts: false, timeframes: ["5m", "15m", "30m", "1H"], minRewardToRisk: 2 },
  "asian-range": { enabled: true, alerts: false, timeframes: ["5m", "15m"], minRewardToRisk: 2 },
  "mean-reversion": { enabled: true, alerts: false, timeframes: ["15m", "30m", "1H"], minRewardToRisk: 2 },
  "volatility-expansion": { enabled: true, alerts: false, timeframes: ["15m", "30m", "1H"], minRewardToRisk: 2 },
};

export const STRATEGY_NAMES: Record<StrategyId, string> = {
  "strict-trend": "Strict Trend",
  fvg: "Fair Value Gap",
  "liquidity-sweep": "Liquidity Sweep",
  "asian-range": "Asian Range Breakout",
  "mean-reversion": "Mean Reversion",
  "volatility-expansion": "Volatility Expansion",
};

/**
 * Which engine makes the dashboard's headline BUY / SELL / WAIT, its active setups and the primary
 * Telegram signals (overridable with the DECISION_ENGINE environment variable, lib/server/strategy-flags.ts):
 *   "legacy"  the original Strict Trend engine (lib/signal/setups/engine.ts) — as before;
 *   "multi"   this multi-regime engine (decide.ts + book.ts), with Strict Trend as one of its modules.
 * The default stays "legacy": the multi-regime engine did NOT meet the activation criteria fixed in
 * docs/multi-regime-validation.md on the MT5 holdout (see docs/multi-regime-backtest.md, 2026-11-17).
 * It can still be selected on the dashboard and forward-tested; switching is one environment variable.
 */
export const ENGINE_CONFIG = { defaultEngine: "legacy" as EngineMode };

/**
 * Modules whose signals may be sent through the legacy engine's optional per-module path
 * (STRATEGY_ALERTS). EMPTY on purpose: no new module has passed a pre-registered validation
 * (docs/forward-validation-plan.md), so STRATEGY_ALERTS has no effect until a module is added here
 * in a reviewed code change. The environment alone can't switch new-strategy alerts on.
 */
export const VALIDATED_FOR_ALERTS: StrategyId[] = [];

export const MULTI_CONFIG = {
  /** Label the multi-strategy panel "Live" (false: shadow mode). The headline verdict is always the Strict Trend engine's. */
  live: false,
  /** The headline regime's chart. */
  primaryTf: "1H" as ChartTimeframe,
  /** A setup counts as current for the decision if it triggered within this many closed bars of its chart. */
  freshBars: 20,
  /** Closed bars searched for triggers on each chart. */
  lookbackBars: 150,
};

/** Market regime thresholds (lib/signal/multi/regime.ts). */
export const REGIME_CONFIG = {
  /** Trending: ADX(14) at least this (Lien, Murphy: above 25 and rising is a trend worth following)... */
  trendAdxEnter: 25,
  /** ...and it stays trending until ADX drops below this (hysteresis). */
  trendAdxExit: 20,
  /** And the 50-EMA must slope at least this many ATR per bar in the trend's direction. */
  minTrendSlopeAtr: 0.03,
  /** Ranging: ADX below this (Lien: under 20 is a range)... */
  rangeAdxMax: 20,
  /** ...a flat 50-EMA (|slope| at most this, ATR per bar)... */
  maxRangeSlopeAtr: 0.03,
  /** ...and volatility not expanding (ATR ratio at most this). */
  maxRangeAtrRatio: 1.15,
  /** High volatility: ATR(14) at least this multiple of its 100-bar median... */
  highVolAtrRatio: 1.8,
  /** ...or the bar's range at least this many ATR (a shock bar). */
  shockBarAtr: 3,
  /** High volatility lasts at least this many bars after the last shock (it doesn't wait for confirmation). */
  highVolHoldBars: 3,
  /** Breakout / transition: the Bollinger bandwidth was in its lowest this-percentile within `compressionLookback` bars... */
  compressionPct: 20,
  compressionLookback: 12,
  /** ...and volatility is now expanding (ATR ratio at least this) or the close left the last 20 bars' range. */
  expansionAtrRatio: 1.2,
  donchianBars: 20,
  /** A new raw regime must hold this many consecutive closed bars before it replaces the current one. */
  confirmBars: 2,
  /** Bars of history the readings need (ATR median, bandwidth percentile). */
  window: 100,
  emaPeriod: 50,
  slopeBars: 5,
  /** Swing points for the structure reading (higher highs and higher lows...). */
  pivotStrength: 3,

  // v2 (multi-regime): every regime is a checklist, so no single reading (ADX included) decides.
  /** Hard ADX floor for a trend (enter / while already trending that way). */
  trendMinAdx: 20,
  trendHoldMinAdx: 17,
  /** Trend: at least this many of its 6 supporting readings. */
  trendEvidenceMin: 4,
  /** Reversal: the trend was confirmed within this many bars... */
  reversalTrendLookback: 10,
  /** ...and a close beyond its last confirmed swing happened within this many bars... */
  reversalBreakBars: 3,
  /** ...with at least this many of 4 corroborating readings. */
  reversalEvidenceMin: 2,
  /** A reversal reading lasts at most this many bars (then the market is re-read). */
  reversalHoldBars: 8,
  /** 20-EMA within this many ATR of the 50-EMA counts as compressed onto it. */
  emaCompressionAtr: 0.25,
  /** Range containment window (bars) and its readings. */
  rangeBars: 30,
  rangeMinCrosses: 3,
  rangeMinWidthAtr: 2.5,
  rangeMaxWidthAtr: 12,
  /** Hard limits for a range: no trend force. */
  rangeMaxAdxHard: 25,
  rangeMaxSlopeHard: 0.05,
  /** Range: at least this many of its 6 readings. */
  rangeEvidenceMin: 3,
  /** Confidence "high": at least this share of the regime's readings, held this many bars. */
  highConfidenceShare: 0.75,
  highConfidenceHeld: 3,
};

/**
 * Which strategies and variants may trade in which regime (lib/signal/multi/router.ts). A module
 * isn't run for a variant its regime doesn't allow: a mean-reversion buy is never taken in a trend.
 */
export const ROUTING: Record<Regime, Partial<Record<StrategyId, readonly Variant[]>>> = {
  // Only in the trend's direction (router.ts).
  trending: {
    "strict-trend": ["trend"],
    fvg: ["continuation"],
    "liquidity-sweep": ["continuation"],
    "volatility-expansion": ["expansion"],
  },
  // Only from the range's edges, never its middle (validate.ts RANGE_LOCATION).
  ranging: {
    "mean-reversion": ["reversal"],
    "liquidity-sweep": ["reversal"],
  },
  breakout: {
    "asian-range": ["breakout", "retest"],
    "volatility-expansion": ["expansion"],
    // Continuation patterns only: Flag and Spike + High 1 (Strict Trend's own gates still apply).
    "strict-trend": ["trend"],
    fvg: ["retest"],
  },
  // A broken trend: only setups in the NEW direction (router.ts), from strategies that trade turns
  // and the first push of a new move. No trend-continuation patterns of the old trend.
  reversal: {
    "liquidity-sweep": ["reversal", "continuation"],
    fvg: ["continuation", "retest"],
    "volatility-expansion": ["expansion"],
  },
  // Stricter filters (HIGH_VOL_FILTERS) and only the Strict Trend engine, which has its own news,
  // stretch and spread guardrails. No breakout chasing on a shock bar.
  "high-volatility": {
    "strict-trend": ["trend"],
  },
  unclear: {},
};

/**
 * Range trades must start near an edge: the entry's position in the range found before the trigger
 * (0 = at the edge the trade starts from, 1 = at the far edge) at most this. The middle has no edge.
 */
export const RANGE_LOCATION = { maxPosition: 0.35 };

/**
 * The decision engine's own risk guards, applied to its signals (replayed over the loaded bars live,
 * and over the whole history in the backtest): no new signal after this much realized loss in a UTC
 * day, or after this many losing signals in a row (until a day has passed since the last loss).
 */
export const GUARD_CONFIG = { maxDailyLossR: 3, maxConsecutiveLosses: 6, streakCooldownHours: 24, maxOpenTrades: 3 };
/** The guard before the optimization (docs/optimization-report.md): 4 losses in a row, at most 2 open. */
export const EXISTING_GUARD = { maxDailyLossR: 3, maxConsecutiveLosses: 4, streakCooldownHours: 24, maxOpenTrades: 2 };

/**
 * Exit management (exits.ts). Starting values chosen a priori (R multiples of the initial risk, bars
 * of the signal's chart); which rules run is decided on the development data only
 * (docs/optimization-protocol.md) and reported in docs/optimization-report.md.
 */
export const EXIT_CONFIG = {
  /** The rules in force (the "fixed" profile by default: see EXIT_PROFILES). */
  rules: { breakEven: false, profitLock: false, trail: false, earlyProfit: false, retracement: false, invalidation: false, time: false },
  breakEvenAtR: 1,
  lockAtR: 1.5,
  lockR: 0.5,
  trailStartR: 2,
  trailAtr: 1.5,
  trailTightAtr: 1,
  /** RSI this many points under its value at the best price = momentum rolling over. */
  rsiRolloverPoints: 10,
  earlyMinNetR: 0.5,
  givebackMinMaxR: 1,
  givebackShare: 0.5,
  givebackMinNetR: 0.3,
  /** Bars of the signal's chart: soft = exit if net positive; hard = exit regardless. */
  maxBars: { range: { soft: 16, hard: 32 }, trend: { soft: 32, hard: 64 } },
};

/**
 * Evidence-based refinements (docs/optimization-report.md: each was decided on the MT5 development
 * period only, never on the consumed holdout). `EXISTING_ENGINE` reproduces the engine before them.
 *   asiaTrendBlock   no trend / breakout / continuation signal on charts up to 1H triggered in the
 *                    Asian session (00:00–07:00 UTC; Lien: thin, range-bound, breakouts fail).
 *                    Range reversals are still allowed there.
 *   dailyAlignment   trend / breakout / continuation signals must not go against the daily chart's
 *                    50-EMA slope (Murphy: trade in the direction of the higher timeframe).
 */
export const OPTIMIZATION = {
  asiaTrendBlock: true,
  dailyAlignment: true,
};
export const EXISTING_ENGINE = { asiaTrendBlock: false, dailyAlignment: false };

/** No exit management: the original fixed stop / target (the existing engine). */
export const FIXED_EXITS = { breakEven: false, profitLock: false, trail: false, earlyProfit: false, retracement: false, invalidation: false, time: false };

/**
 * Exit profiles (server: EXIT_PROFILE). On the development data every management rule RAISED the win
 * rate and SHORTENED holds but LOWERED net expectancy (docs/optimization-report.md), so the default
 * stays "fixed". "quick-profit" (time exit + retracement exit) is the least costly early-profit
 * profile: about half the trades win and holds are ~40% shorter, for a lower net expectancy.
 */
export const EXIT_PROFILES = {
  fixed: FIXED_EXITS,
  "quick-profit": { ...FIXED_EXITS, time: true, retracement: true },
  full: { breakEven: true, profitLock: true, trail: true, earlyProfit: true, retracement: true, invalidation: true, time: true },
};
export type ExitProfile = keyof typeof EXIT_PROFILES;

/** PRE-SIGNALS (early.ts): developing opportunities, never a BUY or SELL by themselves. */
export const EARLY_CONFIG = {
  /** Charts watched. */
  timeframes: ["15m", "30m", "1H", "4H"] as ChartTimeframe[],
  /** A watch item is shown this many bars after it formed (then dropped if nothing happened). */
  maxAgeBars: 24,
  /** An invalidated / confirmed item stays visible this many bars. */
  showResolvedBars: 6,
  /** Compression: bandwidth percentile at most this, and the 20/50 EMAs within this many ATR. */
  compressionPct: 15,
  emaCompressionAtr: 0.3,
  /** Range edge: within this many ATR of support / resistance. */
  edgeAtr: 0.5,
  /** Repeated rejection: this many touches of the same level (within 0.25 ATR) in the range window. */
  minRejections: 3,
};

/** In BREAKOUT / TRANSITION, only these Strict Trend patterns qualify (continuation patterns). */
export const BREAKOUT_STRICT_PATTERNS = ["flag", "spike-high1"] as const;

/** Extra rules on top of the usual validation while the regime is HIGH VOLATILITY. */
export const HIGH_VOL_FILTERS = {
  /** The spread may be at most this share of the risk (normally 15%). */
  maxSpreadRiskShare: 0.1,
  /** Reward-to-risk floor after costs. */
  minNetRewardToRisk: 2.5,
  /** The trigger bar's range at most this many ATR: an unusually large candle is not an entry. */
  maxTriggerBarAtr: 2.5,
};

/** Execution costs on top of the spread (already inside every entry), in dollars per ounce. */
export const COSTS = {
  /** A typical retail XAUUSD commission: $7 per lot round trip = $0.07 per ounce. */
  commission: 0.07,
  /** Expected slippage on entry and exit together. */
  slippage: 0.1,
  /** Fallback spread when there's no live one (the Strict Trend engine's SETUP_RULES.spread). */
  spread: 0.3,
};

/** Validation of every setup before the decision (lib/signal/multi/validate.ts). */
export const VALIDATION = {
  /** The spread may be at most this share of the risk (the Strict Trend engine's own limit). */
  maxSpreadRiskShare: 0.15,
  /** Two setups on the same chart and side whose triggers are this close (bars) are one market move. */
  sameMoveBars: 3,
  /** No trigger from this many minutes before to after a high-impact release (as the Strict Trend engine). */
  newsBeforeMin: 30,
  newsAfterMin: 15,
};

/** Fair Value Gap (supplementary: an SMC concept, not from the four books). */
export const FVG_CONFIG = {
  /** The gap must be at least this many ATR tall. */
  minGapAtr: 0.25,
  /** The middle (displacement) candle's body at least this many ATR. */
  minDisplacementAtr: 0.8,
  /** A gap is watched for this many bars, then dropped. */
  maxAgeBars: 60,
  /** Closing this far beyond the far edge invalidates it (ATR). */
  invalidateAtr: 0.1,
  /** The retest bar closes in at least this part of its own range (0 = low, 1 = high) in the trade's favor. */
  minCloseLocation: 0.5,
  stopBufferAtr: 0.1,
  /** Continuation needs the higher timeframe pointing the same way (50-EMA side and slope). */
  requireHtf: true,
};

/** Liquidity sweep (supplementary SMC naming; the mechanics are Brooks' failed breakouts and Murphy's support/resistance). */
export const SWEEP_CONFIG = {
  /** Swing high / low: beyond this many bars on each side; confirmed only once those bars closed. */
  pivotStrength: 3,
  /** Levels are taken from this many bars back. */
  lookbackBars: 80,
  /** Pivots within this many ATR are one "equal highs / equal lows" level. */
  equalTolAtr: 0.15,
  /** The sweep must poke at least this far beyond the level (ATR)... */
  minPenetrationAtr: 0.05,
  /** ...and at most this far (further is a breakout, not a sweep). */
  maxPenetrationAtr: 1.5,
  /** "close-back": trigger on the sweep bar's close back inside. "structure": also wait for a close beyond the sweep bar's other end. */
  confirmation: "close-back" as "close-back" | "structure",
  /** With "structure": bars allowed for that confirmation. */
  structureBars: 3,
  minCloseLocation: 0.5,
  stopBufferAtr: 0.1,
};

/** Asian range breakout (sessions; Lien, "Day Trading and Swing Trading the Currency Market", ch. 5 and 9). */
export const ASIAN_CONFIG = {
  /** The range: bars inside [start, end) local time in this IANA time zone (DST handled by Intl). */
  asia: { timeZone: "UTC", start: "00:00", end: "07:00" },
  /** Breakouts are taken during London and New York local hours (each in its own time zone and DST). */
  london: { timeZone: "Europe/London", start: "08:00", end: "16:30" },
  newYork: { timeZone: "America/New_York", start: "08:00", end: "12:00" },
  /** The range's height must be within these multiples of the trading chart's ATR. */
  minWidthAtr: 1.5,
  maxWidthAtr: 25,
  /** A breakout closes this far beyond the range (ATR). */
  breakoutBufferAtr: 0.1,
  /** The breakout bar's body at least this share of its range and this many ATR (candle strength). */
  minBodyShare: 0.5,
  minBodyAtr: 0.6,
  /** Retest: within this many bars after the breakout, a bar touches the broken edge and closes beyond it. */
  retestBars: 12,
  /** A breakout that closes back inside the range within this many bars is a false breakout. */
  falseBreakoutBars: 6,
  /** Volatility filter: no breakout while the chart's ATR ratio is above this (shock conditions). */
  maxAtrRatio: 1.8,
  stopBufferAtr: 0.1,
  variants: { breakout: true, retest: true },
};

/** Mean reversion in a range (Murphy ch. 4 support/resistance and ch. 9-10 Bollinger Bands and RSI; Brooks trading ranges). */
export const MEAN_REVERSION_CONFIG = {
  bollingerPeriod: 20,
  bollingerStd: 2,
  rsiPeriod: 14,
  /** Oversold at or below this (or a bullish divergence) — never enough on its own. */
  rsiOversold: 35,
  /** The low must reach within this many ATR of the lower band... */
  bandTolAtr: 0.1,
  /** ...and of the range's support. */
  levelTolAtr: 0.3,
  /** Price-action confirmation: a bull bar closing in the upper part of its range. */
  minCloseLocation: 0.6,
  /** Divergence: the previous swing low within this many bars. */
  divergenceBars: 30,
  /** A close this far beyond the range (ATR) with a strong body is a genuine breakout: the range is off. */
  breakoutAtr: 0.5,
  stopBufferAtr: 0.25,
  targetBufferAtr: 0.1,
  /**
   * Range false breakout (Lien, "Filtering False Breakouts"; Brooks: most breakout attempts from a range
   * fail): a close below support (by at least this many ATR, but not a genuine breakout)...
   */
  falseBreakMinAtr: 0.05,
  /** ...then, within this many bars, a bull bar closing back inside the range in its upper part. */
  falseBreakBars: 3,
};

/** Volatility expansion (Bollinger squeeze and ATR expansion, Murphy ch. 9; Brooks breakouts and spike measured moves). */
export const VOLATILITY_CONFIG = {
  /** Compression: bandwidth in its lowest this-percentile within the last `compressionBars` bars. */
  compressionPct: 20,
  compressionBars: 12,
  /** Expansion bar: range at least this many (previous) ATR... */
  minRangeAtr: 1.5,
  /** ...but at most this many (beyond: an isolated shock, not a breakout). */
  maxRangeAtr: 4,
  minBodyShare: 0.6,
  minCloseLocation: 0.75,
  /** It must close beyond the highest high of this many bars before it (structure breakout). */
  breakoutBars: 20,
  /** Confirmation bars that must hold beyond the breakout level (0: trigger on the expansion bar). */
  confirmBars: 1,
  /** Volatility-adjusted stop: this many ATR from the entry. */
  stopAtr: 1.5,
};
