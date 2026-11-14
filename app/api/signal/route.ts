/**
 * GET /api/signal?shift=<spot − futures>&spot=<live spot price>&mode=<scalp|day|swing>&strategy=<trend|range>
 * Authorization: Bearer <Supabase access token>   (optional)
 *
 * The trading signal: verdict, entry zone, stop, targets, scenario models,
 * technical and fundamental evidence, and the written reasoning. Computed
 * on each request by the pure engine in lib/signal/engine.ts from:
 *   - 7 days of H1 and ~6 months of D1 gold candles (Yahoo GC=F)
 *   - the dollar index and US 10-year yield (Yahoo DX-Y.NYB, ^TNX)
 *   - the scheduled-release calendar (lib/signal/calendar.ts)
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
 *
 * X-Account-Balance and X-Risk-Percent (optional headers, not query params, so
 * the balance stays out of request logs) make the risk agent add a lot size.
 * Previews drop it: with the risk % it would reveal the stop distance.
 */
import { after } from "next/server";
import type { ApiError, SignalResponse } from "@/lib/market-api";
import { maybeRecordSetups } from "@/lib/server/setup-recorder";
import { computeSignal } from "@/lib/server/signal-service";
import { resolveRequestTier } from "@/lib/server/tier";
import { maybeRecordSignal } from "@/lib/server/track-recorder";
import { toFullResponse, toPreview } from "@/lib/signal/redact";
import { YahooError } from "@/lib/yahoo";

const VARY = "Authorization, Cookie, X-Account-Balance, X-Risk-Percent";

export async function GET(request: Request) {
  // Keep the track record current. Runs after the response is sent and
  // never uses this request's parameters (see lib/server/track-recorder.ts).
  after(() => maybeRecordSignal().catch((err) => console.error("[track-record]", err)));
  // And the Strict Trend setup log (server data only; throttled, never throws).
  after(() => maybeRecordSetups());

  try {
    const [signal, { tier }] = await Promise.all([
      computeSignal(new URL(request.url).searchParams, {
        balance: request.headers.get("x-account-balance"),
        riskPercent: request.headers.get("x-risk-percent"),
      }),
      resolveRequestTier(request),
    ]);
    const body: SignalResponse = tier === "premium" ? { ...toFullResponse(signal), tier } : { ...toPreview(signal), tier };
    // Varies by user and by the caller's shift, so never shared-cache it.
    return Response.json(body, { headers: { "Cache-Control": "private, no-store", Vary: VARY } });
  } catch (err) {
    // Market-data errors are written for users; anything else stays in the server log.
    console.error("[signal]", err);
    const status = err instanceof YahooError ? err.status : 502;
    const message = err instanceof YahooError ? err.message : "Couldn't generate the signal right now. Try again in a minute.";
    return Response.json({ error: message } satisfies ApiError, {
      status,
      headers: { "Cache-Control": "private, no-store", Vary: VARY },
    });
  }
}
