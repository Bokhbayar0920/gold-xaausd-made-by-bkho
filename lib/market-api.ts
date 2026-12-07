/**
 * Response shapes of our own API routes (app/api/*). Shared by the route
 * handlers that build them and the hooks that read them.
 */
import type { ChartTimeframe } from "./candles";
import type { PreviewSetupState, SetupState } from "./signal/setups/types";
import type { PlanTier, TieredSignal } from "./tier/access";
import type { LifetimeStats } from "./track/setup-track";
import type { DisplayDriver } from "./macro";
import type { TradingMode } from "./signal/modes";
import type { Candle, MarketSnapshot } from "./types";
import type { DataSourceInfo } from "./data-source";
import type { LiveDirection, LiveSetup, LiveSetupState } from "./signal/live/types";
import type { ScanPreview, ScanResult } from "./signal/live/scanner";

/** The market context plus the setups. Premium receives it as-is. */
export interface FullSignal {
  access: "full";
  /** The trading mode these levels were built for. */
  mode: TradingMode;
  generatedAt: string;
  dataAsOf: { candles: string; macro: string | null };
  /** "spot" when the futures history was shifted onto the live spot price (MT5 data is spot already: shift 0). */
  priceBasis: { kind: "spot" | "futures"; shift: number };
  /**
   * Where the gold prices came from: provider "mt5", the broker's real-time spot data (the normal case),
   * or "yahoo", the delayed GC=F futures backup while the MT5 bridge is unreachable (setup alerts pause).
   */
  dataSource: DataSourceInfo;
  /** Why the backup was used. */
  dataNote?: string;
  /** Reference price the signal was computed at (last H1 close, after shift). */
  price: number;
  market: MarketSnapshot;
  /**
   * The trade decision: one active setup from the pattern engine (Murphy, Lien; lib/signal/setups), or "wait". The score and plan above are context.
   */
  setups: SetupState;
  /** International news drivers: the dollar, the 10-year yield and the next scheduled US release. */
  fundamentals: DisplayDriver[];
  /** The live setup engine (lib/signal/live): one locked BUY / SELL / WAIT answer per chart, all eight charts. */
  live?: LiveSetupState;
}

/**
 * What signed-out visitors receive: the market context and the setups, with
 * every exact level removed on the server (not just hidden in the UI).
 */
export interface PreviewSignal extends Omit<FullSignal, "access" | "setups" | "live"> {
  access: "preview";
  /** The live engine's call per chart, without levels or level-bearing reasons. */
  live?: { spread: number; setups: Array<Pick<LiveSetup, "id" | "tf" | "setupType" | "confidence" | "mtfAlignment" | "triggeredAt"> & { direction: LiveDirection; reasoning?: string[] }> };
  /** Buy, sell or wait, the pattern and timeframe; never the entry, stop or target. */
  setups: PreviewSetupState;
}

/**
 * GET /api/signal?shift=<spot − futures>&spot=<live price>, with an optional Bearer token.
 * Premium gets the full signal; Free (signed out, or a free account) the preview.
 */
export type SignalResponse = (FullSignal | PreviewSignal) & {
  /** Which tier this response was shaped for (lib/tier/access.ts). */
  tier: PlanTier;
};

export interface ApiError {
  error: string;
}

/** GET /api/candles */
export interface CandlesResponse {
  ticker: string; // "XAUUSD" (MT5) or "GC=F" (Yahoo)
  name: string; // "XAUUSD · MT5" or "Gold Dec 26"
  source: "MT5" | "Yahoo Finance";
  /** Provider "mt5": the broker's real-time spot prices (no shift needed). "yahoo": delayed GC=F futures, the backup. */
  dataSource: DataSourceInfo;
  /** The candle length: "1H" for the default 7-day history, otherwise the chart's selected timeframe. */
  interval: ChartTimeframe;
  /** Latest price: the MT5 bid, or Yahoo's futures quote (~10 min delayed). */
  lastPrice: number;
  asOf: string; // ISO
  candles: Candle[];
}

/** GET /api/quote: the broker's live price from the MT5 data bridge (503 { source: null } while it's down). */
export interface QuoteResponse {
  source: "mt5";
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  /** UTC ISO of the tick (null while the bridge learns the broker's UTC offset). */
  time: string | null;
  /** Seconds the price hasn't moved, as seen by the bridge: large while the market is closed. */
  quietSeconds: number;
  dataSource: DataSourceInfo;
}

/** One macro series: latest value and change against the prior session's close. */
export interface DailyQuote {
  ticker: string;
  name: string;
  value: number;
  previousClose: number;
  change: number;
  changePct: number;
  asOf: string; // ISO
}

export type MacroKey = "dxy" | "us10y";

/** GET /api/macro */
export interface MacroResponse {
  fetchedAt: string;
  indicators: Record<MacroKey, DailyQuote | null>;
  /** Per-series failures, so one bad ticker doesn't blank the panel. */
  errors: Partial<Record<MacroKey, string>>;
}

/** GET /api/track-record: the Strict Trend setup log (public.setup_signals), shaped by tier. */
export interface TrackRecordResponse {
  tier: PlanTier;
  rules: { freeDelayMinutes: number; freeHistoryDays: number };
  /** When recording started (setups before it aren't in the log). */
  since: string;
  /** Which prices the levels are in, e.g. "MT5:XAUUSD". */
  priceBasis: string;
  /** Lifetime statistics over every recorded setup, wins and losses alike. The same for every tier. */
  stats: LifetimeStats;
  /** Individual setups, newest first. Free: the last `rules.freeHistoryDays` days; Premium: the whole archive (paged). */
  signals: TieredSignal[];
  /** Pass as `?before=` for the next (older) page (an opaque cursor); null when there's nothing older for this tier. */
  nextBefore: string | null;
}

/** GET /api/tier: the caller's plan (display only; tiered routes decide it again themselves). */
export interface TierResponse {
  tier: PlanTier;
  signedIn: boolean;
}

/**
 * GET /api/signal/scan: the on-demand 8-chart scan (lib/signal/live/scanner.ts). Premium: the full
 * result. Free / signed out: the state, chart, side, type, score and the no-trade reason, no prices.
 */
export type ScanResponse = ((ScanResult & { access: "full" }) | (ScanPreview & { access: "preview" })) & {
  tier: PlanTier;
  dataSource: DataSourceInfo;
};
