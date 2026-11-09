/**
 * Response shapes of our own API routes (app/api/*). Shared by the route
 * handlers that build them and the hooks that read them.
 */
import type { ChartTimeframe } from "./candles";
import type { PreviewSetupState, SetupState } from "./signal/setups/types";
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
  /** "spot" when the futures history was shifted onto the live spot price. */
  priceBasis: { kind: "spot" | "futures"; shift: number };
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
export interface PreviewSignal extends Omit<FullSignal, "access" | "plan" | "scenarios" | "preview" | "setups"> {
  access: "preview";
  plan: Omit<TradePlan, "entryZone" | "takeProfit" | "stopLoss" | "holdHours">;
  /** Buy, sell or wait, the pattern and timeframe; never the entry, stop or target. */
  setups: PreviewSetupState;
}

/** GET /api/signal?shift=<spot − futures>&spot=<live price>, with an optional Bearer token. */
export type SignalResponse = FullSignal | PreviewSignal;

export interface ApiError {
  error: string;
}

/** GET /api/candles */
export interface CandlesResponse {
  ticker: string; // "GC=F"
  name: string; // "Gold Dec 26"
  source: "Yahoo Finance";
  /** The candle length: "1H" for the default 7-day history, otherwise the chart's selected timeframe. */
  interval: ChartTimeframe;
  /** Latest Yahoo quote for the ticker (futures, ~10 min delayed). */
  lastPrice: number;
  asOf: string; // ISO
  candles: Candle[];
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
