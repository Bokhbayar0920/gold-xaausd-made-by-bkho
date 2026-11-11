/**
 * GET /api/quote
 * The broker's live gold price from the MT5 data bridge: { source: "mt5", symbol, bid, ask,
 * spread, time, quietSeconds }. The dashboard polls it every ~2 seconds for the ticking price.
 *
 * 503 { source: null, error } while the bridge is unreachable or not set up: the dashboard then
 * falls back to its streaming feed. Public (no levels in it); cached for a second at the edge so
 * many visitors share one bridge call.
 */
import type { QuoteResponse } from "@/lib/market-api";
import { MT5_SYMBOL, getTick, mt5Configured } from "@/lib/server/mt5";

export async function GET() {
  if (!mt5Configured) {
    return Response.json({ source: null, error: "The MT5 bridge isn't set up." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const t = await getTick();
    const body: QuoteResponse = { source: "mt5", symbol: t.symbol || MT5_SYMBOL, bid: t.bid, ask: t.ask, spread: t.spread, time: t.time, quietSeconds: t.quietSeconds };
    // A second at Vercel's edge (shared by visitors); browsers never reuse it.
    return Response.json(body, { headers: { "Cache-Control": "no-store", "CDN-Cache-Control": "public, s-maxage=1" } });
  } catch {
    return Response.json({ source: null, error: "The MT5 bridge is unreachable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
