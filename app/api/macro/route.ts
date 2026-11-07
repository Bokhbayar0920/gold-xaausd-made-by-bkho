/**
 * GET /api/macro
 * Live macro drivers for gold from Yahoo Finance:
 *   DX-Y.NYB  ICE US Dollar Index
 *   ^TNX      US 10-year Treasury yield, quoted in percent (4.84 = 4.84%)
 *
 * Each series fails independently: if one ticker errors, the other still
 * returns and the error is reported under `errors`.
 */
import type { ApiError, MacroResponse } from "@/lib/market-api";
import { MACRO_REVALIDATE, getMacroSnapshot } from "@/lib/server/market-data";

export async function GET() {
  const snapshot = await getMacroSnapshot();
  if (snapshot.indicators.dxy === null && snapshot.indicators.us10y === null) {
    return Response.json({ error: Object.values(snapshot.errors).join(" ") } satisfies ApiError, { status: 502 });
  }
  const body: MacroResponse = { fetchedAt: new Date().toISOString(), ...snapshot };
  return Response.json(body, {
    headers: { "Cache-Control": `public, s-maxage=${MACRO_REVALIDATE}, stale-while-revalidate=600` },
  });
}
