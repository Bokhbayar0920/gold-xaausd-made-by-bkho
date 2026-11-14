/**
 * Market data loaders shared by the API routes. Server-side only.
 *
 * Gold prices come from one of two sources, never mixed within one computation:
 *   "mt5"    the broker's real-time XAUUSD from the MT5 data bridge (lib/server/mt5.ts): the
 *            primary source.
 *   "yahoo"  COMEX gold futures (GC=F) from Yahoo Finance, about 10 minutes delayed and a few
 *            dollars above spot: the backup, only while the bridge is unreachable or not set up.
 * Each gold loader takes the source; withMarketSource runs a whole computation on MT5 and, if any
 * MT5 call fails, runs it again on Yahoo. The dollar index and the 10-year yield always come from
 * Yahoo (brokers don't carry them).
 *
 * Yahoo calls go through fetchChart's Next data cache; MT5 calls through the bridge client's
 * short memory cache.
 */
import "server-only";
import { rebucket, TIMEFRAME_SECONDS, type ChartTimeframe } from "../candles";
import type { DailyQuote, MacroKey } from "../market-api";
import type { Candle } from "../types";
import { fetchChart, toCandles, toDailyCandles, toDailyQuote, toHourlyCandles } from "../yahoo";
import { BridgeError, MT5_SYMBOL, getCandles, getTick, mt5Configured } from "./mt5";

/** COMEX gold futures, front month. Yahoo has no spot series (XAUUSD=X is delisted). */
export const GOLD_TICKER = "GC=F";

export type MarketSource = "mt5" | "yahoo";

/** How records name their prices (public.signals.price_basis): MT5 data, or Yahoo's futures ticker. */
export const priceBasisOf = (source: MarketSource) => (source === "mt5" ? `MT5:${MT5_SYMBOL}` : GOLD_TICKER);

/**
 * Runs `load` on MT5 data; if the bridge isn't set up or any MT5 call fails, runs it again on
 * Yahoo's. `fallbackReason` says why the backup was used.
 */
export async function withMarketSource<T>(
  load: (source: MarketSource) => Promise<T>,
): Promise<{ value: T; source: MarketSource; fallbackReason?: string }> {
  if (mt5Configured) {
    try {
      return { value: await load("mt5"), source: "mt5" };
    } catch (err) {
      if (!(err instanceof BridgeError)) throw err;
      console.warn("[market-data] MT5 unavailable, using the Yahoo backup:", err.message);
      return { value: await load("yahoo"), source: "yahoo", fallbackReason: err.message };
    }
  }
  return { value: await load("yahoo"), source: "yahoo", fallbackReason: "The MT5 bridge isn't set up." };
}

/** One MT5 timeframe with the live tick: the bid as the last price, the tick's time as of. */
async function fromMt5(tf: ChartTimeframe): Promise<GoldHourly> {
  const [candles, tick] = await Promise.all([getCandles(tf), getTick()]);
  return {
    ticker: MT5_SYMBOL,
    name: `${MT5_SYMBOL} · MT5`,
    lastPrice: tick.bid,
    asOf: tick.time ?? new Date((candles[candles.length - 1].time) * 1000).toISOString(),
    candles,
    source: "mt5",
  };
}

export const CANDLES_REVALIDATE = 60;
export const DAILY_REVALIDATE = 300;
export const MACRO_REVALIDATE = 300;

export interface GoldHourly {
  ticker: string;
  name: string;
  lastPrice: number;
  asOf: string;
  candles: Candle[];
  source: MarketSource;
}

/** H1 gold candles: MT5's last 1,500 bars, or Yahoo's last 7 days. */
export async function getGoldHourly(source: MarketSource): Promise<GoldHourly> {
  if (source === "mt5") return fromMt5("1H");
  // `range` (not a moving period1/period2) keeps the URL stable, so the cache hits.
  const chart = await fetchChart(GOLD_TICKER, { interval: "1h", range: "7d", includePrePost: "false" }, CANDLES_REVALIDATE);
  const candles = toHourlyCandles(chart);
  const lastBar = candles[candles.length - 1];
  if (!lastBar) throw new Error("Yahoo Finance returned no gold candles.");
  return {
    ticker: GOLD_TICKER,
    name: chart.meta.shortName ?? "Gold futures",
    lastPrice: chart.meta.regularMarketPrice ?? lastBar.close,
    asOf: new Date((chart.meta.regularMarketTime ?? lastBar.time) * 1000).toISOString(),
    candles,
    source: "yahoo",
  };
}

/** A year or more of D1 gold candles: a settled 50-day EMA and a 200-day EMA for swing mode. */
export async function getGoldDaily(source: MarketSource): Promise<Candle[]> {
  if (source === "mt5") return getCandles("1D");
  const chart = await fetchChart(GOLD_TICKER, { interval: "1d", range: "1y" }, DAILY_REVALIDATE);
  return toDailyCandles(chart);
}

/** Intraday gold candles for scalp (M5, M15) and day-trade (M30) modes. */
const INTRADAY = {
  M5: { interval: "5m", range: "2d", seconds: 300, revalidate: 60 },
  M15: { interval: "15m", range: "5d", seconds: 900, revalidate: 120 },
  M30: { interval: "30m", range: "5d", seconds: 1800, revalidate: 120 },
} as const;

const INTRADAY_TF: Record<keyof typeof INTRADAY, ChartTimeframe> = { M5: "5m", M15: "15m", M30: "30m" };

export async function getGoldIntraday(tf: keyof typeof INTRADAY, source: MarketSource): Promise<Candle[]> {
  if (source === "mt5") return getCandles(INTRADAY_TF[tf]);
  const spec = INTRADAY[tf];
  const chart = await fetchChart(GOLD_TICKER, { interval: spec.interval, range: spec.range, includePrePost: "false" }, spec.revalidate);
  return toCandles(chart, spec.seconds);
}

/**
 * History for the chart's timeframe selector (1H keeps using getGoldHourly).
 * Yahoo has no 4-hour bars, so 4H is built from 60 days of H1. Ranges are the
 * shortest that fill the chart, inside Yahoo's limits (1m: 7 days, 5m-30m: 60).
 */
const CHART_SOURCES: Record<Exclude<ChartTimeframe, "1H">, { interval: string; range: string; revalidate: number }> = {
  "1m": { interval: "1m", range: "1d", revalidate: 30 },
  "5m": { interval: "5m", range: "5d", revalidate: 60 },
  "15m": { interval: "15m", range: "5d", revalidate: 60 },
  "30m": { interval: "30m", range: "1mo", revalidate: 120 },
  "4H": { interval: "1h", range: "60d", revalidate: DAILY_REVALIDATE },
  "1D": { interval: "1d", range: "2y", revalidate: DAILY_REVALIDATE },
  "1W": { interval: "1wk", range: "5y", revalidate: DAILY_REVALIDATE },
};

export const chartRevalidate = (tf: Exclude<ChartTimeframe, "1H">) => CHART_SOURCES[tf].revalidate;

export async function getGoldChart(tf: Exclude<ChartTimeframe, "1H">, source: MarketSource): Promise<GoldHourly> {
  if (source === "mt5") return fromMt5(tf);
  const spec = CHART_SOURCES[tf];
  const chart = await fetchChart(GOLD_TICKER, { interval: spec.interval, range: spec.range, includePrePost: "false" }, spec.revalidate);
  const period = TIMEFRAME_SECONDS[tf];
  // Clean on the source grid first, then roll up when the chart wants longer bars. Weekly bars
  // are cleaned on the daily grid: a 7-day grid from UNIX time 0 starts on Thursdays, which
  // would file each week under the wrong Monday.
  const grid = toCandles(chart, tf === "4H" ? 3600 : tf === "1W" ? 86_400 : period);
  const candles = tf === "4H" || tf === "1W" ? rebucket(grid, period) : grid;
  const lastBar = candles[candles.length - 1];
  if (!lastBar) throw new Error("Yahoo Finance returned no gold candles.");
  return {
    ticker: GOLD_TICKER,
    name: chart.meta.shortName ?? "Gold futures",
    lastPrice: chart.meta.regularMarketPrice ?? lastBar.close,
    asOf: new Date((chart.meta.regularMarketTime ?? lastBar.time) * 1000).toISOString(),
    candles,
    source: "yahoo",
  };
}

/** About 60 days of H1 (MT5: the last 1,500 bars), which swing mode aggregates into H4 structure. */
export async function getGoldHourlyLong(source: MarketSource): Promise<Candle[]> {
  if (source === "mt5") return getCandles("1H");
  const chart = await fetchChart(GOLD_TICKER, { interval: "1h", range: "60d", includePrePost: "false" }, DAILY_REVALIDATE);
  return toHourlyCandles(chart);
}

const MACRO_TICKERS: Record<MacroKey, string> = {
  dxy: "DX-Y.NYB", // ICE US Dollar Index
  us10y: "^TNX", // US 10-year Treasury yield, in percent
};

export interface MacroSnapshot {
  indicators: Record<MacroKey, DailyQuote | null>;
  errors: Partial<Record<MacroKey, string>>;
  /** 20-trading-day changes, loaded for swing mode only. */
  trend?: Record<MacroKey, { changePct: number; change: number } | null>;
}

/** DXY and the 10-year yield. Each series fails on its own. */
export async function getMacroSnapshot(): Promise<MacroSnapshot> {
  const keys = Object.keys(MACRO_TICKERS) as MacroKey[];
  const settled = await Promise.allSettled(
    keys.map(async (key) => {
      // Daily bars over a week give the latest value plus the prior session's close.
      const chart = await fetchChart(MACRO_TICKERS[key], { interval: "1d", range: "5d" }, MACRO_REVALIDATE);
      return toDailyQuote(chart);
    }),
  );
  const snapshot: MacroSnapshot = { indicators: { dxy: null, us10y: null }, errors: {} };
  settled.forEach((result, i) => {
    const key = keys[i];
    if (result.status === "fulfilled") snapshot.indicators[key] = result.value;
    else snapshot.errors[key] = result.reason instanceof Error ? result.reason.message : "Request failed.";
  });
  return snapshot;
}

/**
 * 20-trading-day change of the dollar index and the 10-year yield, for swing
 * mode's macro trend. `change` is in the series' own units (percentage points
 * for ^TNX). A series that fails is left out.
 */
export async function getMacroTrend(): Promise<NonNullable<MacroSnapshot["trend"]>> {
  const keys = Object.keys(MACRO_TICKERS) as MacroKey[];
  const settled = await Promise.allSettled(
    keys.map(async (key) => {
      const closes = toDailyCandles(await fetchChart(MACRO_TICKERS[key], { interval: "1d", range: "3mo" }, MACRO_REVALIDATE)).map((c) => c.close);
      if (closes.length < 21) return null;
      const now = closes[closes.length - 1];
      const then = closes[closes.length - 21];
      return { change: now - then, changePct: ((now - then) / then) * 100 };
    }),
  );
  const out: NonNullable<MacroSnapshot["trend"]> = { dxy: null, us10y: null };
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") out[keys[i]] = r.value;
  });
  return out;
}
