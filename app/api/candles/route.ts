/**
 * GET /api/candles[?tf=1m|5m|15m|30m|1H|4H|1D|1W]
 * Gold candles from Yahoo Finance. Without `tf` (or with tf=1H): the last 7
 * days of H1, which the ticker, the spot-basis measurement and the chart's
 * 1H view share. Other timeframes feed the chart's timeframe selector.
 *
 * Yahoo has no spot gold series (XAUUSD=X is delisted), so this is COMEX
 * gold futures (GC=F, front month). Futures trade a few dollars above
 * spot; the dashboard shifts the history onto the live OANDA spot price.
 */
import { isChartTimeframe } from "@/lib/candles";
import type { ApiError, CandlesResponse } from "@/lib/market-api";
import { CANDLES_REVALIDATE, chartRevalidate, getGoldChart, getGoldHourly } from "@/lib/server/market-data";
import { YahooError } from "@/lib/yahoo";

export async function GET(request: Request) {
  const tf = new URL(request.url).searchParams.get("tf") ?? "1H";
  if (!isChartTimeframe(tf)) {
    return Response.json({ error: "Unknown timeframe." } satisfies ApiError, { status: 400 });
  }
  try {
    const gold = tf === "1H" ? await getGoldHourly() : await getGoldChart(tf);
    const body: CandlesResponse = { ...gold, source: "Yahoo Finance", interval: tf };
    const maxAge = tf === "1H" ? CANDLES_REVALIDATE : chartRevalidate(tf);
    return Response.json(body, {
      headers: { "Cache-Control": `public, s-maxage=${maxAge}, stale-while-revalidate=300` },
    });
  } catch (err) {
    const status = err instanceof YahooError ? err.status : 502;
    const message = err instanceof Error ? err.message : "Couldn't load gold candles.";
    return Response.json({ error: message } satisfies ApiError, { status });
  }
}
