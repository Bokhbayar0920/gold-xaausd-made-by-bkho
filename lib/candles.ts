/** Candle helpers shared by the chart and the ticker. */
import type { Candle } from "./types";

const HOUR = 3600;
const DAY = 24 * HOUR;

/** The chart's timeframes, shortest first. */
export const CHART_TIMEFRAMES = ["1m", "5m", "15m", "30m", "1H", "4H", "1D", "1W"] as const;
export type ChartTimeframe = (typeof CHART_TIMEFRAMES)[number];

export const isChartTimeframe = (v: unknown): v is ChartTimeframe =>
  typeof v === "string" && (CHART_TIMEFRAMES as readonly string[]).includes(v);

/** Candle length in seconds. */
export const TIMEFRAME_SECONDS: Record<ChartTimeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1H": HOUR,
  "4H": 4 * HOUR,
  "1D": DAY,
  "1W": 7 * DAY,
};

/**
 * Start (UTC seconds) of the candle a moment falls into. Candles sit on a UTC
 * grid; weeks start on Monday 00:00 UTC (UNIX time 0 was a Thursday, so the
 * weekly grid is shifted by 4 days). `anchor`: the start of any candle on the
 * wanted grid instead, e.g. a broker's H4 and D1 bars, which follow its server
 * clock (22:00 UTC days on a UTC+2 server).
 */
export function candleStart(seconds: number, period: number, anchor?: number): number {
  const offset = anchor !== undefined ? ((anchor % period) + period) % period : period === 7 * DAY ? 4 * DAY : 0;
  return Math.floor((seconds - offset) / period) * period + offset;
}

/** Roll candles up into a longer period (seconds), on the same grid as candleStart (and `anchor`). */
export function rebucket(candles: Candle[], period: number, anchor?: number): Candle[] {
  const out: Candle[] = [];
  for (const c of candles) {
    const t = candleStart(c.time, period, anchor);
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
    } else if (!last || t > last.time) {
      out.push({ ...c, time: t });
    }
  }
  return out;
}

/** Roll H1 candles up into a higher timeframe (e.g. 4 for H4). */
export function aggregateCandles(candles: Candle[], hours: number): Candle[] {
  const bucket = hours * HOUR;
  const out: Candle[] = [];
  for (const c of candles) {
    const t = Math.floor(c.time / bucket) * bucket;
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
    } else {
      out.push({ ...c, time: t });
    }
  }
  return out;
}

/**
 * Move a whole series by a fixed amount. Used to put futures history onto
 * the spot price: delta = live spot − latest futures quote.
 */
export function shiftCandles(candles: Candle[], delta: number): Candle[] {
  if (delta === 0) return candles;
  const r = (n: number) => Math.round((n + delta) * 100) / 100;
  return candles.map((c) => ({ time: c.time, open: r(c.open), high: r(c.high), low: r(c.low), close: r(c.close) }));
}

/** Start of the candle (UTC seconds) that a timestamp in ms falls into. */
export const bucketStart = (ms: number, hours: number) => {
  const bucket = hours * HOUR;
  return Math.floor(ms / 1000 / bucket) * bucket;
};

/**
 * Fold one trade into a bar list, in place: update the last bar, or open a
 * new one if `time` (a bucket start, UTC seconds) is newer. Returns the bar
 * touched, or null for a late trade that belongs to an already-closed bar.
 */
export function applyTrade(bars: Candle[], time: number, price: number): Candle | null {
  const last = bars[bars.length - 1];
  if (last && time < last.time) return null;
  if (!last || time > last.time) {
    const bar = { time, open: price, high: price, low: price, close: price };
    bars.push(bar);
    return bar;
  }
  last.close = price;
  last.high = Math.max(last.high, price);
  last.low = Math.min(last.low, price);
  return last;
}

/** History plus the bars built from live trades since the page opened. */
export function withSessionBars(history: Candle[], session: Candle[]): Candle[] {
  const last = history[history.length - 1];
  if (!last) return session.map((c) => ({ ...c }));
  const out = history.slice();
  for (const bar of session) {
    if (bar.time < last.time) continue;
    if (bar.time === last.time) {
      const merged = out[out.length - 1];
      out[out.length - 1] = {
        ...merged,
        high: Math.max(merged.high, bar.high),
        low: Math.min(merged.low, bar.low),
        close: bar.close,
      };
    } else {
      out.push({ ...bar });
    }
  }
  return out;
}

export interface DayStats {
  /** Price 24 trading hours ago */
  open: number;
  high: number;
  low: number;
}

/**
 * Change and range over the last 24 H1 candles (24 trading hours, so a
 * Monday morning compares against Friday). Null until there's enough history.
 */
export function dayStats(hourly: Candle[]): DayStats | null {
  if (hourly.length < 25) return null;
  const last24 = hourly.slice(-24);
  return {
    open: hourly[hourly.length - 25].close,
    high: Math.max(...last24.map((c) => c.high)),
    low: Math.min(...last24.map((c) => c.low)),
  };
}
