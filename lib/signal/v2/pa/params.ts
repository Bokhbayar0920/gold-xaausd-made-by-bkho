/**
 * R003 (XAUUSD_HIGH_PROB_PA_FROZEN) constants. They are a copy of `constants` in pa_monitor/FROZEN.json,
 * and tests/pa-r003.test.mts fails if the two ever differ. Do not change a number here: a changed rule is
 * a new system, a new registration in evaluation/research-log/ and a new variant.
 */
export const PA = {
  SWING_K: 2,
  ATR_PERIOD: 14,
  MIN_SWINGS_PER_SIDE: 2,
  SWEEP_LOOKBACK_BARS: 50,
  BOS_WINDOW_BARS: 12,
  BOS_BODY_FRACTION: 0.6,
  BOS_RANGE_ATR: 1.0,
  ZONE_BELOW_ATR: 0.25,
  ZONE_ABOVE_ATR: 0.5,
  DISCOUNT_FRACTION: 0.4,
  LEG_HALF: 0.5,
  SL_BUFFER_ATR_M15: 0.2,
  MIN_RR: 2.0,
  RISK_MIN_ATR_M15: 0.5,
  RISK_MAX_ATR_M15: 4.0,
  SPREAD_MAX_FRACTION_OF_RISK: 0.1,
  M30_SIDEWAYS_BARS: 20,
  M30_SIDEWAYS_ATR: 3.0,
  M30_OPPOSITE_BOS_BARS: 12,
  FRESH_SECONDS: 180,
  VALIDITY_HOURS: 6,
  COOLDOWN_HOURS: 4,
  EXPIRY_HOURS: 24,
  REFRESH_MS: 100,
  ALERT_AFTER_SECONDS: 10,
  ERROR_RATE_LIMIT_SECONDS: 300,
} as const;

export const PA_SYSTEM = "XAUUSD_HIGH_PROB_PA_FROZEN";
export const PA_REGISTRY_ID = "R003";

export const PA_TFS = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"] as const;
export type PaTf = (typeof PA_TFS)[number];

export const PA_TF_SECONDS: Record<PaTf, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };

/** The chart names of lib/candles.ts for each PaTf. */
export const PA_CHART_TF: Record<PaTf, "1m" | "5m" | "15m" | "30m" | "1H" | "4H" | "1D" | "1W"> = {
  M1: "1m",
  M5: "5m",
  M15: "15m",
  M30: "30m",
  H1: "1H",
  H4: "4H",
  D1: "1D",
  W1: "1W",
};

/** Bars to load per timeframe: enough for ATR(14), 50-bar lookbacks and several swings. */
export const PA_HISTORY: Record<PaTf, number> = { M1: 1500, M5: 1500, M15: 1000, M30: 1000, H1: 1000, H4: 600, D1: 400, W1: 200 };
