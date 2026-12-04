/**
 * Trading styles of setups, by the chart they formed on: Scalp (1m, 5m), and Day trade (15m, 30m,
 * 1H). The same two words as the trading modes. A mode's charts can span
 * two styles (scalp mode trades 15m too, which is a day-trade chart here); the style follows the
 * chart, so the Active trades and Pending setups filters sort every setup the same way.
 */
import { isChartTimeframe, type ChartTimeframe } from "../candles";
import type { TradingMode } from "./modes";

export type TradeStyle = TradingMode;
export type StyleFilter = "all" | TradeStyle;
export const TRADE_STYLES: readonly TradeStyle[] = ["scalp", "day"];

/** Charts a setup can form on. 4H / 1D / 1W are direction charts only: no multi-day setups. */
export const STYLE_OF_TIMEFRAME: Record<ChartTimeframe, TradeStyle> = {
  "1m": "scalp",
  "5m": "scalp",
  "15m": "day",
  "30m": "day",
  "1H": "day",
  // Direction charts only (no setup forms on them); mapped so any old id still renders.
  "4H": "day",
  "1D": "day",
  "1W": "day",
};

/** The style of a setup id ("1H:flag:long:…"), or null for anything else (a trade typed by hand). */
export function styleOfSetupId(id: string | null | undefined): TradeStyle | null {
  const tf = id?.split(":")[0];
  return isChartTimeframe(tf) ? STYLE_OF_TIMEFRAME[tf] : null;
}

export const isStyleFilter = (v: unknown): v is StyleFilter => v === "all" || TRADE_STYLES.includes(v as TradeStyle);
