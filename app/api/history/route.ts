/**
 * GET /api/history
 * Authorization: Bearer <Supabase access token>   (optional)
 *
 * The signal track record. Brings open signals up to date against the
 * latest candles (at most once a minute per server instance), then returns
 * the win rate and the most recent signals. Everyone sees the stats and
 * outcomes. Prices follow the tier (lib/server/tier.ts): Premium sees every
 * signal's prices, Free only those of signals that have finished.
 *
 * Win rate = wins / (wins + losses). Pending, running and expired signals
 * don't count. See lib/track-record.ts for the scoring rules.
 */
import type { ApiError, HistoryEntry, HistoryResponse } from "@/lib/market-api";
import { GOLD_TICKER } from "@/lib/server/market-data";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";
import { resolveRequestTier } from "@/lib/server/tier";
import { resolveOpenSignals } from "@/lib/server/track-recorder";
import { isOpen, normalizeRow, trackStats, type SignalRow } from "@/lib/track-record";

/** Rows used for the stats, newest first. */
const STATS_WINDOW = 500;
/** Rows returned as the recent list. */
const LIST_SIZE = 20;
/** Signed-out responses are identical for everyone, so serve them from memory briefly. */
const PUBLIC_CACHE_MS = 60_000;

let publicCache: { at: number; body: HistoryResponse } | null = null;

const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization, Cookie" };

export async function GET(request: Request) {
  const admin = getSupabaseAdmin();
  if (!admin) {
    return Response.json(
      { error: "The track record isn't set up yet: add the Supabase keys to .env.local (see README)." } satisfies ApiError,
      { status: 503, headers: noStore },
    );
  }

  try {
    const premium = (await resolveRequestTier(request)).tier === "premium";
    if (!premium && publicCache && Date.now() - publicCache.at < PUBLIC_CACHE_MS) {
      return Response.json(publicCache.body, { headers: noStore });
    }

    const query = await admin.from("signals").select("*").order("created_at", { ascending: false }).limit(STATS_WINDOW);
    // PGRST205 / 42P01: the table doesn't exist yet. Say what to do instead of a generic failure.
    if (query.error && (query.error.code === "PGRST205" || query.error.code === "42P01")) {
      return Response.json(
        { error: "The track record table doesn't exist yet: run supabase/schema.sql in the Supabase SQL Editor." } satisfies ApiError,
        { status: 503, headers: noStore },
      );
    }
    if (query.error) throw new Error(query.error.message);

    // Never fails the request: if candles are unavailable, rows come back unresolved.
    const rows = await resolveOpenSignals((query.data ?? []).map(normalizeRow));
    const toEntry = (r: SignalRow): HistoryEntry => ({
      id: r.id,
      createdAt: r.created_at,
      verdict: r.verdict,
      direction: r.direction,
      conviction: r.conviction,
      outcome: r.outcome_status,
      resolvedAt: r.resolved_at,
      rMultiple: r.r_multiple,
      // Free: a running signal's prices stay out of the response; a finished one's are shown.
      ...(premium || !isOpen(r.outcome_status)
        ? {
            levels: {
              entryLow: r.entry_low,
              entryHigh: r.entry_high,
              entry: r.entry_price,
              tp1: r.tp1,
              tp2: r.tp2,
              sl: r.sl,
              exit: r.exit_price,
            },
          }
        : {}),
    });

    const body: HistoryResponse = {
      access: premium ? "full" : "preview",
      // The latest record's prices: "MT5:XAUUSD" (broker data) or "GC=F" (futures, older or backup records).
      priceBasis: rows[0]?.price_basis ?? GOLD_TICKER,
      stats: trackStats(rows),
      signals: rows.slice(0, LIST_SIZE).map(toEntry),
    };
    if (!premium) publicCache = { at: Date.now(), body };
    return Response.json(body, { headers: noStore });
  } catch (err) {
    // Details go to the server log; the browser gets a plain message.
    console.error("[history]", err);
    return Response.json(
      { error: "The track record is unavailable right now. Try again in a minute." } satisfies ApiError,
      { status: 502, headers: noStore },
    );
  }
}
