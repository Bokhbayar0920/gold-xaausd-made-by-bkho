/**
 * Yahoo Finance chart API. Server-side only: called from the route
 * handlers in app/api, so the browser never talks to Yahoo and one
 * cached response serves every user.
 *
 * Endpoint: https://query1.finance.yahoo.com/v8/finance/chart/{ticker}
 * Public and keyless, but unofficial: undocumented, rate-limited and
 * subject to change. Cache aggressively and fail soft.
 */
import type { DailyQuote } from "./market-api";
import type { Candle } from "./types";

const CHART_BASE = "https://query1.finance.yahoo.com/v8/finance/chart/";

interface ChartMeta {
  symbol: string;
  shortName?: string;
  longName?: string;
  regularMarketPrice?: number;
  regularMarketTime?: number; // UNIX seconds
  /** Close before the first bar of the requested range (not yesterday's close). */
  chartPreviousClose?: number;
}

type Series = (number | null)[];

export interface ChartResult {
  meta: ChartMeta;
  timestamp?: number[];
  indicators: { quote: { open?: Series; high?: Series; low?: Series; close?: Series }[] };
}

interface ChartEnvelope {
  chart?: {
    result?: ChartResult[] | null;
    error?: { code: string; description: string } | null;
  };
}

export class YahooError extends Error {
  /** HTTP status our route should answer with. */
  readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "YahooError";
    this.status = status;
  }
}

/**
 * Fetch one chart. `revalidateSeconds` goes to Next's data cache, so
 * repeated calls within the window don't reach Yahoo. Keep `params`
 * stable (use `range`, not a moving period1/period2) or every call
 * becomes a cache miss.
 */
export async function fetchChart(
  ticker: string,
  params: Record<string, string>,
  revalidateSeconds: number,
): Promise<ChartResult> {
  const url = `${CHART_BASE}${encodeURIComponent(ticker)}?${new URLSearchParams(params)}`;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; GoldDesk/1.0)", Accept: "application/json" },
      next: { revalidate: revalidateSeconds },
    });
  } catch {
    throw new YahooError("Couldn't reach Yahoo Finance.", 504);
  }

  if (res.status === 429) throw new YahooError("Yahoo Finance is rate limiting requests. Try again shortly.", 503);

  const body = (await res.json().catch(() => null)) as ChartEnvelope | null;
  const result = body?.chart?.result?.[0];
  if (!res.ok || !result) {
    const why = body?.chart?.error?.description;
    throw new YahooError(why ? `Yahoo Finance: ${why}` : `Yahoo Finance returned HTTP ${res.status}.`);
  }
  return result;
}

const HOUR = 3600;
const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

/**
 * Yahoo bars -> clean candles on a fixed grid of `bucketSeconds` (3600 for
 * H1, 86400 for D1). Yahoo pads closed periods with null bars (dropped
 * here) and stamps the forming bar with the last trade time, e.g. 11:48
 * (snapped into its period and merged).
 */
export function toCandles(result: ChartResult, bucketSeconds: number, decimals = 2): Candle[] {
  const t = result.timestamp ?? [];
  const q = result.indicators.quote[0] ?? {};
  const out: Candle[] = [];

  for (let i = 0; i < t.length; i++) {
    const o = q.open?.[i];
    const h = q.high?.[i];
    const l = q.low?.[i];
    const c = q.close?.[i];
    if (o == null || h == null || l == null || c == null) continue;

    const time = Math.floor(t[i] / bucketSeconds) * bucketSeconds;
    const last = out[out.length - 1];
    if (last && time < last.time) continue;
    if (last && time === last.time) {
      last.high = Math.max(last.high, round(h, decimals));
      last.low = Math.min(last.low, round(l, decimals));
      last.close = round(c, decimals);
    } else {
      out.push({ time, open: round(o, decimals), high: round(h, decimals), low: round(l, decimals), close: round(c, decimals) });
    }
  }
  return out;
}

/** Clean H1 candles. */
export const toHourlyCandles = (result: ChartResult, decimals = 2) => toCandles(result, HOUR, decimals);

/** Clean D1 candles, bucketed by UTC day. */
export const toDailyCandles = (result: ChartResult, decimals = 2) => toCandles(result, 24 * HOUR, decimals);

/**
 * Latest value and change versus the prior session's close, from daily
 * bars. The last bar is normally the current session; if it's more than
 * a day older than the latest quote, Yahoo hasn't opened today's bar
 * yet, so the last bar itself is the prior close.
 */
export function toDailyQuote(result: ChartResult, decimals = 3): DailyQuote {
  const { meta } = result;
  const t = result.timestamp ?? [];
  const closes = result.indicators.quote[0]?.close ?? [];
  const bars: { time: number; close: number }[] = [];
  t.forEach((time, i) => {
    const close = closes[i];
    if (close != null) bars.push({ time, close });
  });

  const last = bars[bars.length - 1];
  const value = meta.regularMarketPrice ?? last?.close;
  if (value == null || !last) throw new YahooError(`Yahoo Finance has no recent data for ${meta.symbol}.`);

  const quoteTime = meta.regularMarketTime ?? last.time;
  const lastBarIsStale = quoteTime - last.time > 24 * HOUR;
  const previousClose = lastBarIsStale ? last.close : (bars[bars.length - 2]?.close ?? meta.chartPreviousClose);
  if (previousClose == null) throw new YahooError(`Yahoo Finance has no prior close for ${meta.symbol}.`);

  const change = value - previousClose;
  return {
    ticker: meta.symbol,
    name: meta.shortName ?? meta.longName ?? meta.symbol,
    value: round(value, decimals),
    previousClose: round(previousClose, decimals),
    change: round(change, decimals + 1),
    changePct: round((change / previousClose) * 100, 3),
    asOf: new Date(quoteTime * 1000).toISOString(),
  };
}
