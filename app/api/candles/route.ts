/**
 * GET /api/candles
 * Last 7 days of H1 gold candles from Yahoo Finance.
 *
 * Yahoo has no spot gold series (XAUUSD=X is delisted), so this is COMEX
 * gold futures (GC=F, front month). Futures trade a few dollars above
 * spot; the dashboard shifts the history onto the live OANDA spot price.
 */
import type { ApiError, CandlesResponse } from "@/lib/market-api";
import { CANDLES_REVALIDATE, getGoldHourly } from "@/lib/server/market-data";
import { YahooError } from "@/lib/yahoo";

export async function GET() {
  try {
    const gold = await getGoldHourly();
    const body: CandlesResponse = { ...gold, source: "Yahoo Finance", interval: "1h" };
    return Response.json(body, {
      headers: { "Cache-Control": `public, s-maxage=${CANDLES_REVALIDATE}, stale-while-revalidate=300` },
    });
  } catch (err) {
    const status = err instanceof YahooError ? err.status : 502;
    const message = err instanceof Error ? err.message : "Couldn't load gold candles.";
    return Response.json({ error: message } satisfies ApiError, { status });
  }
}
