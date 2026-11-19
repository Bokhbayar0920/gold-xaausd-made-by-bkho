/**
 * Response shapes of our own API routes (app/api/*). Shared by the route
 * handlers that build them and the hooks that read them.
 */
import type { ChartTimeframe } from "./candles";
import type { MarketActivity, PreviewMarketActivity } from "./signal/activity/types";
import type { EngineMode, MultiState, PreviewMultiState } from "./signal/multi/types";
import type { PreviewSetupState, SetupState } from "./signal/setups/types";
import type { PlanTier, TieredSignal } from "./tier/access";
import type { LifetimeStats } from "./track/setup-track";
import type { DisplayDriver } from "./macro";
import type { TradingMode } from "./signal/modes";
import type {
  Candle,
  DirectionScore,
  MarketSnapshot,
  StructureTally,
  Reasoning,
  ScenarioSet,
  TechnicalSignal,
  TradePlan,
} from "./types";

/** One scored input to the signal. */
export interface SignalComponent {
  id: "d1Trend" | "h1Trend" | "macd" | "rsi" | "structure" | "emaLong" | "dxy" | "us10y";
  label: string;
  group: "technical" | "fundamental";
  /** −1 (bearish for gold) to +1 (bullish). */
  score: number;
  weight: number;
  /** False when the data is missing; the input is then left out of the score. */
  available: boolean;
  /** Short reading, e.g. "Below 4,214". */
  reading: string;
  /** One-sentence, data-driven explanation used in the narrative. */
  sentence: string;
  /**
   * Versions without price levels, for signed-out previews. Set where the
   * full text quotes a level the plan can be anchored on (moving averages).
   */
  publicReading?: string;
  publicSentence?: string;
}

/** Everything the engine computes. Signed-in users receive it as-is (minus `preview`). */
export interface FullSignal {
  access: "full";
  /** The trading mode these levels were built for. */
  mode: TradingMode;
  generatedAt: string;
  dataAsOf: { candles: string; macro: string | null };
  /** "spot" when the futures history was shifted onto the live spot price (MT5 data is spot already: shift 0). */
  priceBasis: { kind: "spot" | "futures"; shift: number };
  /**
   * Where the gold prices came from: "mt5", the broker's real-time data (the normal case), or
   * "yahoo", the delayed futures backup while the MT5 bridge is unreachable (setup alerts pause).
   */
  dataSource: "mt5" | "yahoo";
  /** Why the backup was used. */
  dataNote?: string;
  /** Reference price the signal was computed at (last H1 close, after shift). */
  price: number;
  score: {
    total: number;
    technical: number | null;
    fundamental: number | null;
    components: SignalComponent[];
    /** Buy/Sell at ±lean, strong at ±strong; an input counts as neutral within ±neutral. */
    thresholds: { lean: number; strong: number; neutral: number };
    /** The point score behind the verdict, as shown on the direction gauge. Public (no price levels). */
    direction: DirectionScore;
    /** Order blocks and liquidity sweeps behind the "structure" input. Counts only, public. */
    structure: StructureTally;
    /** Price against the long-term daily EMAs behind the "emaLong" input. Sides only, public. */
    emas: { period: number; side: "above" | "below" }[];
  };
  market: MarketSnapshot;
  plan: TradePlan;
  scenarios: ScenarioSet;
  /**
   * The trade decision: one active setup from the pattern engine (Murphy, Lien, Brooks,
   * Bulkowski; lib/signal/setups), or "wait". The score and plan above are context.
   */
  setups: SetupState;
  /**
   * The regime-aware multi-strategy view (lib/signal/multi): regimes, modules, zones and its own
   * decision. Computed on MT5 data only ("unavailable" otherwise). In shadow mode (the default) it is
   * shown alongside the Strict Trend verdict, not instead of it.
   */
  multi?: MultiState;
  /**
   * The server's PRIMARY decision engine (DECISION_ENGINE): "legacy" = Strict Trend makes the
   * headline unless another view is picked; "multi" = the multi-regime engine does.
   */
  engine?: EngineMode;
  /** Supplementary Market Activity (lib/signal/activity): observable events, not signals. */
  activity?: MarketActivity;
  technicals: TechnicalSignal[];
  fundamentals: DisplayDriver[];
  reasoning: Reasoning;
  /** Level-free text for the preview. Stripped before a full signal is sent. */
  preview?: {
    headline: string;
    rationale: string;
    brief: TradePlan["brief"];
    summary: string;
    sections: { title: string; body: string }[];
    flipConditions: string[];
    /** Ticker trend line without the 50-day EMA's price (a target candidate). */
    trendSummary: string;
  };
}

/**
 * What signed-out visitors receive: the call, score and evidence, with
 * every exact level removed on the server (not just hidden in the UI).
 */
export interface PreviewSignal extends Omit<FullSignal, "access" | "plan" | "scenarios" | "preview" | "setups" | "multi" | "activity"> {
  /** Market Activity without price levels or the internal lean. */
  activity?: PreviewMarketActivity;
  access: "preview";
  plan: Omit<TradePlan, "entryZone" | "takeProfit" | "stopLoss" | "holdHours">;
  /** Buy, sell or wait, the pattern and timeframe; never the entry, stop or target. */
  setups: PreviewSetupState;
  /** The multi-strategy view without any price or per-timeframe reading. */
  multi?: PreviewMultiState;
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
  /** "mt5": the broker's real-time prices (spot, no shift needed). "yahoo": delayed futures, the backup. */
  dataSource: "mt5" | "yahoo";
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

/** One past signal in GET /api/history. `levels` only for signed-in users. */
export interface HistoryEntry {
  id: string;
  createdAt: string;
  verdict: "strong_buy" | "buy" | "sell" | "strong_sell";
  direction: "long" | "short";
  conviction: number;
  outcome: "pending" | "active" | "win" | "loss" | "expired";
  resolvedAt: string | null;
  rMultiple: number | null;
  levels?: { entryLow: number; entryHigh: number; entry: number; tp1: number; tp2: number; sl: number; exit: number | null };
}

/** GET /api/history */
export interface HistoryResponse {
  access: "full" | "preview";
  /** Instrument the recorded prices are in (futures; outcomes are scored on the same series). */
  priceBasis: string;
  stats: {
    total: number;
    wins: number;
    losses: number;
    open: number;
    expired: number;
    winRate: number | null;
    avgR: number | null;
    totalR: number;
  };
  signals: HistoryEntry[];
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
