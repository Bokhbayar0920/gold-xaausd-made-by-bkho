/**
 * The live engine's whole rule set: few, fixed numbers, chosen before testing (Davey's and Aronson's
 * point that every extra free parameter adds data-mining risk). See docs/STRATEGY_RULES.md for the
 * sources. These are adaptations of the books, not book-validated or backtest-validated values.
 */
import type { ChartTimeframe } from "../../candles";

export const LIVE_RULES = {
  /** Higher-chart trend: ADX(14) at least this (Lien, Table 8.2: below 20 is a weak / range market). */
  minHtfAdx: 20,
  /** Strong-trend bonus line (Lien, Table 8.2: above 25 is a strong trend). Score only, not a gate. */
  strongHtfAdx: 25,
  /** Trend averages (Murphy ch. 9: moving averages define and follow the trend). */
  fastEma: 20,
  slowEma: 50,
  /** Pullback depth window as a share of the impulse (Murphy ch. 4: corrections retrace 1/3 to 2/3). */
  minRetrace: 0.3,
  maxRetrace: 0.7,
  /** The pullback must reach this close to the 20 EMA (in ATR) to count as a test of value. */
  emaTouchAtr: 0.25,
  /** Compression: the last `boxBars` bars span at most `maxBoxAtr` ATR (measured before the box). */
  boxBars: 10,
  maxBoxAtr: 2.5,
  /** Liquidity sweep: the level is the lowest low of bars [i-25, i-4]; the sweep is in the last 3 bars. */
  sweepLookback: 25,
  sweepRecentBars: 3,
  /** Stop beyond the structure by this much ATR (plus the spread). */
  bufferAtr: 0.1,
  /** Stops tighter than this many ATR are noise-level and skipped; wider than `maxRiskAtr` too far. */
  minRiskAtr: 0.5,
  maxRiskAtr: 4,
  /** Non-negotiable: reward at least twice the risk, spread included. */
  minRewardToRisk: 2,
  /** Harris (transaction costs): the spread may be at most this share of the risk ... */
  maxSpreadRiskShare: 0.2,
  /** ... and at most this share of the execution chart's ATR (a blown-out spread means thin liquidity). */
  maxSpreadAtr: 0.5,
  /** Closed bars searched for the most recent trigger; older setups are no longer reported. */
  lookbackBars: 30,
  /** Bars needed before anything is computed (EMA50, ADX warm-up). */
  minBars: 80,
  /** Charts at or below 15m: no trigger in this UTC hour range [from, to) (Lien ch. 5: thin Asian session). */
  quietSessionUtc: [0, 7] as const,
  /** Charts at or below 1H: no trigger this many minutes before / after a high-impact release. */
  newsBeforeMin: 30,
  newsAfterMin: 15,
  /** Assumed spread when no live one is available (dollars). */
  defaultSpread: 0.3,
} as const;

/** The bias (higher) chart of each execution chart. 1W has no higher chart in the feed, so it biases itself. */
export const BIAS_TIMEFRAME: Record<ChartTimeframe, ChartTimeframe> = {
  "1m": "15m",
  "5m": "1H",
  "15m": "1H",
  "30m": "4H",
  "1H": "4H",
  "4H": "1D",
  "1D": "1W",
  "1W": "1W",
};
