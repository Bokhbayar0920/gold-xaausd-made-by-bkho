/**
 * Market data loaders shared by the API routes. Server-side only.
 *
 * Every call goes through fetchChart's Next data cache, so /api/candles,
 * /api/macro and /api/signal read the same Yahoo snapshot within each
 * cache window instead of calling each other over HTTP.
 */
import type { DailyQuote, MacroKey } from "../market-api";
import type { Candle } from "../types";
import { fetchChart, toCandles, toDailyCandles, toDailyQuote, toHourlyCandles } from "../yahoo";

/** COMEX gold futures, front month. Yahoo has no spot series (XAUUSD=X is delisted). */
export const GOLD_TICKER = "GC=F";

export const CANDLES_REVALIDATE = 60;
export const DAILY_REVALIDATE = 300;
export const MACRO_REVALIDATE = 300;

export interface GoldHourly {
  ticker: string;
  name: string;
  lastPrice: number;
  asOf: string;
  candles: Candle[];
}

/** Last 7 days of H1 gold candles. */
export async function getGoldHourly(): Promise<GoldHourly> {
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
  };
}

/** A year of D1 gold candles: a settled 50-day EMA and a 200-day EMA for swing mode. */
export async function getGoldDaily(): Promise<Candle[]> {
  const chart = await fetchChart(GOLD_TICKER, { interval: "1d", range: "1y" }, DAILY_REVALIDATE);
  return toDailyCandles(chart);
}

/** Intraday gold candles for scalp (M5, M15) and day-trade (M30) modes. */
const INTRADAY = {
  M5: { interval: "5m", range: "2d", seconds: 300, revalidate: 60 },
  M15: { interval: "15m", range: "5d", seconds: 900, revalidate: 120 },
  M30: { interval: "30m", range: "5d", seconds: 1800, revalidate: 120 },
} as const;

export async function getGoldIntraday(tf: keyof typeof INTRADAY): Promise<Candle[]> {
  const spec = INTRADAY[tf];
  const chart = await fetchChart(GOLD_TICKER, { interval: spec.interval, range: spec.range, includePrePost: "false" }, spec.revalidate);
  return toCandles(chart, spec.seconds);
}

/** About 60 days of H1, which swing mode aggregates into H4 structure. */
export async function getGoldHourlyLong(): Promise<Candle[]> {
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
