/**
 * GET /api/candles[?tf=1m|5m|15m|30m|1H|4H|1D|1W]
 * Gold candles for the chart and the ticker. Without `tf` (or with tf=1H): H1, which the ticker,
 * the chart's 1H view and (on the backup) the spot-basis measurement share.
 *
 * From the broker's MT5 data in real time (lib/server/mt5.ts), already spot prices. While the MT5
 * bridge is unreachable or not set up: COMEX gold futures from Yahoo Finance (GC=F), about 10
 * minutes delayed and a few dollars above spot, which the dashboard shifts onto the live price.
 * `dataSource` says which.
 */
import { isChartTimeframe } from "@/lib/candles";
import type { ApiError, CandlesResponse } from "@/lib/market-api";
import { CANDLES_REVALIDATE, chartRevalidate, getGoldChart, getGoldHourly, withMarketSource } from "@/lib/server/market-data";
import { candleTtlSeconds } from "@/lib/server/mt5";
import { YahooError } from "@/lib/yahoo";

export async function GET(request: Request) {
  const tf = new URL(request.url).searchParams.get("tf") ?? "1H";
  if (!isChartTimeframe(tf)) {
    return Response.json({ error: "Unknown timeframe." } satisfies ApiError, { status: 400 });
  }
  try {
    const { value: gold, source } = await withMarketSource((s) => (tf === "1H" ? getGoldHourly(s) : getGoldChart(tf, s)));
    const { source: _source, ...rest } = gold;
    const body: CandlesResponse = { ...rest, source: source === "mt5" ? "MT5" : "Yahoo Finance", dataSource: source, interval: tf };
    // Shared caching only at Vercel's edge (CDN-Cache-Control): MT5 as fresh as the bridge client's
    // cache (5 s for M1), Yahoo its own refresh times. Browsers must ask every time (no-cache):
    // their own stale-while-revalidate would show candles from before the data source changed
    // (MT5 -> backup or back) after a reload.
    const maxAge = source === "mt5" ? candleTtlSeconds(tf) : tf === "1H" ? CANDLES_REVALIDATE : chartRevalidate(tf);
    return Response.json(body, {
      headers: {
        "Cache-Control": "no-cache",
        "CDN-Cache-Control": `public, s-maxage=${maxAge}, stale-while-revalidate=${source === "mt5" ? maxAge : 300}`,
      },
    });
  } catch (err) {
    // Yahoo's messages are written for users; anything else (bridge details) stays in the server log.
    if (!(err instanceof YahooError)) console.error("[candles]", err);
    const status = err instanceof YahooError ? err.status : 502;
    const message = err instanceof YahooError ? err.message : "Couldn't load gold candles. Try again in a minute.";
    return Response.json({ error: message } satisfies ApiError, { status, headers: { "Cache-Control": "no-store" } });
  }
}
