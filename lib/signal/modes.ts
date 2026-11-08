/**
 * Trading modes. Each one is a profile of numbers that the three agents read,
 * so a mode changes where the engine looks for an entry, how far a stop sits
 * and what counts as a worthwhile target. The verdict itself (the weighted
 * score from trend, momentum, dollar and yields) is shared by all modes:
 * every mode trades in the same direction, but at its own scale.
 *
 * Distances are in "units": the mode's volatility yardstick.
 *   Scalp       the 15-minute ATR(14)
 *   Day trade   the daily ATR(14)
 *   Swing       the daily ATR(14)
 * With gold's daily range near $86 and a 15-minute ATR near $8, a scalp zone
 * is about $0.50–2, a day-trade zone $2.50–10 and a swing zone $7–26.
 */
import type { Timeframe } from "../types";

export type TradingMode = "scalp" | "day" | "swing";
export const TRADING_MODES: readonly TradingMode[] = ["scalp", "day", "swing"];
export const DEFAULT_MODE: TradingMode = "day";

export const isTradingMode = (x: unknown): x is TradingMode => x === "scalp" || x === "day" || x === "swing";

export interface ModeProfile {
  mode: TradingMode;
  /** Order blocks, sweeps and the finest swings are read on this timeframe. */
  entryTf: Timeframe;
  /** Its bar length, in hours (hold-time estimate). */
  entryBarHours: number;
  /** The volatility unit: 15-minute ATR (scalp) or daily ATR. */
  unitTf: "M15" | "D1";

  technical: {
    /** Farthest the zone's near edge may be from price (units). */
    maxEntryDistance: number;
    /** Candidates closer than this merge into one cluster (units). */
    clusterGap: number;
    minZoneWidth: number;
    maxZoneWidth: number;
    /** utility = confluence score / (1 + k × distance in units). */
    distancePenalty: number;
    /** Lookbacks, in entry-timeframe bars. */
    orderBlockLookback: number;
    sweepLookback: number;
    /** An order block's follow-through must reach this many entry-timeframe ATRs. */
    displacementAtr: number;
    /** A cluster scoring this much counts as full confluence (1.0). */
    fullConfluence: number;
  };

  risk: {
    /** Stop distance beyond the zone's far edge (units). */
    stopBuffer: number;
    /** Reward-to-risk floors to target 1 and target 2. */
    minRR: number;
    minRR2: number;
    /** Targets closer than this to price or to each other merge (units). */
    minTargetGap: number;
    /** A broker limit order for this mode expires after this many hours. */
    orderExpiryHours: number;
  };

  fundamental: {
    /** Releases within this many hours are flagged. */
    eventHorizonHours: number;
    /**
     * "ignore": scalps live inside one session, so the day's dollar and yield
     * moves don't matter. "daily": today's change. "trend": the 20-day trend.
     */
    macro: "ignore" | "daily" | "trend";
  };
}

export const MODE_PROFILES: Record<TradingMode, ModeProfile> = {
  scalp: {
    mode: "scalp",
    entryTf: "M5",
    entryBarHours: 5 / 60,
    unitTf: "M15",
    technical: {
      maxEntryDistance: 3,
      clusterGap: 0.12,
      minZoneWidth: 0.06,
      maxZoneWidth: 0.24,
      distancePenalty: 0.8,
      orderBlockLookback: 144, // 12 hours of M5
      sweepLookback: 72, // 6 hours
      displacementAtr: 1.5,
      fullConfluence: 4,
    },
    risk: { stopBuffer: 0.25, minRR: 1.5, minRR2: 2.5, minTargetGap: 0.2, orderExpiryHours: 2 },
    fundamental: { eventHorizonHours: 4, macro: "ignore" },
  },
  day: {
    mode: "day",
    entryTf: "M30",
    entryBarHours: 0.5,
    unitTf: "D1",
    technical: {
      maxEntryDistance: 0.9,
      clusterGap: 0.06,
      minZoneWidth: 0.03,
      maxZoneWidth: 0.12,
      distancePenalty: 0.6,
      orderBlockLookback: 96, // 2 days of M30
      sweepLookback: 48, // 1 day
      displacementAtr: 1.5,
      fullConfluence: 4.5,
    },
    risk: { stopBuffer: 0.2, minRR: 2, minRR2: 3, minTargetGap: 0.2, orderExpiryHours: 12 },
    fundamental: { eventHorizonHours: 24, macro: "daily" },
  },
  swing: {
    mode: "swing",
    entryTf: "H4",
    entryBarHours: 4,
    unitTf: "D1",
    technical: {
      maxEntryDistance: 2.5,
      clusterGap: 0.15,
      minZoneWidth: 0.08,
      maxZoneWidth: 0.3,
      distancePenalty: 0.4,
      orderBlockLookback: 180, // 30 days of H4
      sweepLookback: 90, // 15 days
      displacementAtr: 1.5,
      fullConfluence: 5,
    },
    risk: { stopBuffer: 0.5, minRR: 2.5, minRR2: 4, minTargetGap: 0.5, orderExpiryHours: 120 },
    fundamental: { eventHorizonHours: 120, macro: "trend" },
  },
};
