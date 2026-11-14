/**
 * GET /api/tier
 * Authorization: Bearer <Supabase access token>   (optional)
 *
 * The caller's plan, as the server decides it (lib/server/tier.ts: read from the database), for
 * the pricing page's "Your plan" marker. Display only: every route that returns tiered data
 * decides the tier again on its own.
 */
import type { TierResponse } from "@/lib/market-api";
import { resolveRequestTier } from "@/lib/server/tier";

export async function GET(request: Request) {
  const { tier, user } = await resolveRequestTier(request);
  return Response.json({ tier, signedIn: user !== null } satisfies TierResponse, {
    headers: { "Cache-Control": "private, no-store", Vary: "Authorization, Cookie" },
  });
}
