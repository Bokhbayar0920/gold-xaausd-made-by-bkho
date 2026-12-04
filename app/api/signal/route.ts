/**
 * GET /api/signal?shift=<spot − futures>&spot=<live spot price>&mode=<scalp|day>&strategy=<trend|range>
 * Authorization: Bearer <Supabase access token>   (optional)
 *
 * The trading setups (entry, stop loss, take profit) from the pattern engines in lib/signal/setups
 * (books: Murphy, Lien), plus the market context from lib/signal/engine.ts: the price and trend, the
 * dollar index and US 10-year yield (Yahoo DX-Y.NYB, ^TNX) and the scheduled international news
 * (lib/signal/calendar.ts), which also keeps scalp and day setups out of release windows.
 *
 * Access, by tier (lib/server/tier.ts, read from the database): Premium gets the full signal the
 * moment it's computed. Free (signed out, or an account without Premium) gets a preview with every
 * exact level and the per-timeframe gate readings removed here, on the server (lib/signal/redact.ts);
 * each setup's levels reach Free later through /api/track-record, after it closes or 45 minutes.
 *
 * `shift` puts the futures history onto spot and `spot` is the live price,
 * both measured by the client, so levels and text match the screen.
 * `strategy` picks the setup engine: trend (Strict Trend, the default) or range
 * (Active / Range-bound, lib/signal/setups/range-engine.ts).
 */
import { after } from "next/server";
import type { ApiError, SignalResponse } from "@/lib/market-api";
import { maybeRecordSetups } from "@/lib/server/setup-recorder";
import { computeSignal } from "@/lib/server/signal-service";
import { resolveRequestTier } from "@/lib/server/tier";
import { toFullResponse, toPreview } from "@/lib/signal/redact";
import { YahooError } from "@/lib/yahoo";
import { noStoreVarying } from "@/lib/server/http";

const HEADERS = noStoreVarying();

export async function GET(request: Request) {
  // Keep the Strict Trend setup log current (server data only; throttled, never throws).
  after(() => maybeRecordSetups());

  try {
    const [signal, { tier }] = await Promise.all([
      computeSignal(new URL(request.url).searchParams),
      resolveRequestTier(request),
    ]);
    const body: SignalResponse = tier === "premium" ? { ...toFullResponse(signal), tier } : { ...toPreview(signal), tier };
    // Varies by user and by the caller's shift, so never shared-cache it.
    return Response.json(body, { headers: HEADERS });
  } catch (err) {
    // Market-data errors are written for users; anything else stays in the server log.
    console.error("[signal]", err);
    const status = err instanceof YahooError ? err.status : 502;
    const message = err instanceof YahooError ? err.message : "Couldn't generate the signal right now. Try again in a minute.";
    return Response.json({ error: message } satisfies ApiError, {
      status,
      headers: HEADERS,
    });
  }
}
