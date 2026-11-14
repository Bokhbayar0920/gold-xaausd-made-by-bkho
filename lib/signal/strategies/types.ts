/**
 * Shapes shared by the research strategies and their backtest (lib/signal/strategies). Research only:
 * none of this reaches the dashboard verdict or the Telegram / push alerts.
 */
import type { ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import type { SetupLevels, SetupPattern, SetupSide } from "../setups/types";

/** The 5 live Strict Trend patterns, each measured as its own strategy. */
export const STRICT_PATTERNS = ["flag", "spike-high1", "high2-ema", "false-breakout", "perfect-order"] as const satisfies readonly SetupPattern[];
export type StrictPattern = (typeof STRICT_PATTERNS)[number];

export type StrategyId = `strict:${StrictPattern}` | "liquidity-sweep" | "fvg" | "bos-choch" | "order-block" | "asian-range-breakout" | "london-breakout";

/** Every strategy, in report order (also the tie-break when two signals of a composite share a bar). */
export const STRATEGY_IDS: readonly StrategyId[] = [...STRICT_PATTERNS.map((p) => `strict:${p}` as const), "liquidity-sweep", "fvg", "bos-choch", "order-block", "asian-range-breakout", "london-breakout"];

export interface StrategySignal {
  /** `<tf>:<strategy>:<side>:<trigger bar open time>`. */
  id: string;
  strategy: StrategyId;
  tf: ChartTimeframe;
  directionTf: ChartTimeframe;
  side: SetupSide;
  /** Trigger bar's index in the chart's candles, and its close (the entry moment), UTC ISO. */
  index: number;
  triggeredAt: string;
  /** Real prices, spread included (the live engine's pricing). */
  levels: SetupLevels;
  /** First bar after the trigger that touched the stop or the target (both in one bar: the stop). */
  outcome: "target" | "stop" | null;
  doneAt: number | null;
  /** The swing level the setup is built on (single-counting key), for strategies that have one. */
  level?: { key: string; price: number };
  /** Strategy-specific tags (BOS / CHoCH: subtype "BOS" or "CHoCH"). */
  meta?: { subtype?: string };
}

export interface ScanInput {
  tf: ChartTimeframe;
  bars: Candle[];
  dirTf: ChartTimeframe;
  dirBars: Candle[];
  /** Bars still forming at this moment (unix seconds) never trigger. */
  nowSec: number;
  spread: number;
  /** First bar index scanned (default 30, the live engine's floor). */
  from?: number;
  /** 1H candles, for strategies with a common 1H ATR yardstick (London Breakout). */
  hourly?: Candle[];
}
