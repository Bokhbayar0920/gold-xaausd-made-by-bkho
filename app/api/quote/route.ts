/**
 * GET /api/quote
 * The broker's live gold price from the MT5 data bridge: { source: "mt5", symbol, bid, ask,
 * spread, time, quietSeconds, dataSource }. The dashboard polls it every second for the ticking price.
 * The tick is read at the bridge's 100 ms cadence with in-flight sharing (lib/server/live-quote.ts),
 * so the bridge sees at most ten reads a second per server instance, however many visitors poll.
 *
 * 503 { source: null, error } while the bridge is unreachable or not set up: the dashboard then
 * falls back to its streaming feed. Public (no levels in it); cached for a second at the edge so
 * many visitors share one bridge call.
 */
import type { QuoteResponse } from "@/lib/market-api";
import { mt5Source } from "@/lib/data-source";
import { getLiveTick } from "@/lib/server/live-quote";
import { MT5_SYMBOL, mt5Configured } from "@/lib/server/mt5";

export async function GET() {
  if (!mt5Configured) {
    return Response.json({ source: null, error: "The MT5 bridge isn't set up." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const t = await getLiveTick();
    const symbol = t.symbol || MT5_SYMBOL;
    const body: QuoteResponse = {
      source: "mt5",
      symbol,
      bid: t.bid,
      ask: t.ask,
      spread: t.spread,
      time: t.time,
      quietSeconds: t.quietSeconds,
      dataSource: mt5Source({ symbol, spread: t.spread, tickTime: t.time }),
    };
    // A second at Vercel's edge (shared by visitors); browsers never reuse it.
    return Response.json(body, { headers: { "Cache-Control": "no-store", "CDN-Cache-Control": "public, s-maxage=1" } });
  } catch {
    return Response.json({ source: null, error: "The MT5 bridge is unreachable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
