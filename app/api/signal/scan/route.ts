/**
 * GET /api/signal/scan
 * Authorization: Bearer <Supabase access token>   (optional)
 *
 * On-demand "Арилжаа шинжлэх / Scan Trade Setup": the live engine's rules run over all eight charts
 * (lib/signal/live/scanner.ts) on the broker's MT5 data, with the same lock store as /api/signal.
 * One answer: ENTER_NOW (a locked setup, R:R >= 2), UPCOMING_SETUP (bias valid, price in a setup
 * zone; the exact close that triggers it) or NO_TRADE (chop, spread, news / quiet session, no data).
 * On the delayed futures backup it is always NO_TRADE. Never an order: display only.
 *
 * Premium gets the full result. Free / signed out get the state, chart, side, type, score and the
 * no-trade reason, with every price removed here on the server.
 */
import type { ApiError, ScanResponse } from "@/lib/market-api";
import { noStoreVarying } from "@/lib/server/http";
import { computeScan } from "@/lib/server/signal-service";
import { resolveRequestTier } from "@/lib/server/tier";
import { toScanPreview } from "@/lib/signal/live/scanner";

const HEADERS = noStoreVarying();

/** Scans per caller per minute: each one reads all eight charts from the bridge. */
const LIMIT = 12;
const recent = new Map<string, number[]>();

function limited(key: string, now: number): boolean {
  const mine = (recent.get(key) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= LIMIT) return true;
  recent.set(key, [...mine, now]);
  if (recent.size > 5000) recent.clear(); // bounded: a flood of keys can't grow it forever
  return false;
}

export async function GET(request: Request) {
  try {
    const { tier, user } = await resolveRequestTier(request);
    const key = user?.id ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
    if (limited(key, Date.now())) {
      return Response.json({ error: "Too many scans in the last minute. Try again shortly." } satisfies ApiError, { status: 429, headers: HEADERS });
    }
    const { scan, dataSource } = await computeScan();
    const body: ScanResponse =
      tier === "premium" ? { ...scan, access: "full", tier, dataSource } : { ...toScanPreview(scan), access: "preview", tier, dataSource };
    return Response.json(body, { headers: HEADERS });
  } catch (err) {
    console.error("[scan]", err);
    return Response.json({ error: "Couldn't run the scan right now. Try again in a minute." } satisfies ApiError, { status: 502, headers: HEADERS });
  }
}
