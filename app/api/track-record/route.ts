/**
 * GET /api/track-record?before=<cursor>&limit=<1-200>
 * Authorization: Bearer <Supabase access token>   (optional)
 *
 * The Strict Trend setup log (public.setup_signals, recorded by lib/server/setup-recorder.ts).
 *
 *   stats    lifetime statistics over EVERY recorded setup (wins, losses, open; win rate, net R,
 *            profit factor), identical for every tier. Nothing is filtered or hidden.
 *   signals  the individual setups, newest first, shaped by lib/tier/access.ts serializeSignalForTier:
 *              Premium  every setup with its levels and the 8-timeframe breakdown, the whole archive
 *                       (paged with `before`);
 *              Free     the last 7 days; a running setup younger than 45 minutes has no prices in the
 *                       response (entry, stop, target, R:R are null), a closed or older one shows them
 *                       with its verified result. No timeframe breakdown.
 */
import { after } from "next/server";
import type { ApiError, TrackRecordResponse } from "@/lib/market-api";
import { maybeRecordSetups } from "@/lib/server/setup-recorder";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";
import { resolveRequestTier } from "@/lib/server/tier";
import { TIER_RULES, historyCutoff, serializeSignalForTier } from "@/lib/tier/access";
import { TRACK_RECORD_START, lifetimeStats, normalizeSetupRow, rowToSignal, type LifetimeStats } from "@/lib/track/setup-track";

const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization, Cookie" };
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
/** The lifetime statistics read every row; once per 30 s per instance is plenty. */
const STATS_CACHE_MS = 30_000;
let statsCache: { at: number; stats: LifetimeStats } | null = null;

const isMissingTable = (code?: string) => code === "PGRST205" || code === "42P01";

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

/** Every row's outcome and result, 1,000 at a time: the statistics must cover the whole table. */
async function allOutcomes(admin: Admin) {
  const out: { outcome: "open" | "win" | "loss"; r_multiple: number | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("setup_signals").select("id, outcome, r_multiple").order("id").range(from, from + 999);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    for (const r of data ?? []) out.push({ outcome: r.outcome, r_multiple: r.r_multiple === null ? null : Number(r.r_multiple) });
    if (!data || data.length < 1000) return out;
  }
}

export async function GET(request: Request) {
  // Keep the log current (server data only, throttled, never throws).
  after(() => maybeRecordSetups());

  const admin = getSupabaseAdmin();
  if (!admin) {
    return Response.json({ error: "The track record isn't set up yet: add the Supabase keys (see README)." } satisfies ApiError, {
      status: 503,
      headers: noStore,
    });
  }

  const url = new URL(request.url);
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, MAX_LIMIT) : DEFAULT_LIMIT;
  // The cursor is "<trigger ISO>|<id>" of the last row of the previous page: setups can share a trigger time.
  const [rawAt, rawId] = (url.searchParams.get("before") ?? "").split("|");
  const before =
    rawAt && Number.isFinite(Date.parse(rawAt)) && rawId && /^[\w:.-]{1,80}$/.test(rawId) ? { at: new Date(rawAt).toISOString(), id: rawId } : null;

  try {
    const { tier } = await resolveRequestTier(request);
    const now = new Date();

    let stats = statsCache && Date.now() - statsCache.at < STATS_CACHE_MS ? statsCache.stats : null;
    if (!stats) {
      stats = lifetimeStats(await allOutcomes(admin));
      statsCache = { at: Date.now(), stats };
    }

    // Free: only the last 7 days of individual setups. Premium: the whole archive.
    const cutoff = historyCutoff(tier, now);
    let query = admin
      .from("setup_signals")
      .select("*")
      .order("triggered_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);
    if (cutoff) query = query.gte("triggered_at", cutoff.toISOString());
    // Values in double quotes: the timestamp and the id contain ":" and ".", reserved in PostgREST's filter syntax.
    if (before) query = query.or(`triggered_at.lt."${before.at}",and(triggered_at.eq."${before.at}",id.lt."${before.id}")`);
    const { data, error } = await query;
    if (error) throw Object.assign(new Error(error.message), { code: error.code });

    const rows = (data ?? []).map(normalizeSetupRow);
    const page = rows.slice(0, limit);
    const body: TrackRecordResponse = {
      tier,
      rules: { freeDelayMinutes: TIER_RULES.freeDelayMinutes, freeHistoryDays: TIER_RULES.freeHistoryDays },
      since: TRACK_RECORD_START,
      priceBasis: page[0]?.price_basis ?? "MT5:XAUUSD",
      stats,
      signals: page.map((r) => serializeSignalForTier(rowToSignal(r), tier, now)),
      nextBefore: rows.length > limit ? `${new Date(page[page.length - 1].triggered_at).toISOString()}|${page[page.length - 1].id}` : null,
    };
    return Response.json(body, { headers: noStore });
  } catch (err) {
    if (isMissingTable((err as { code?: string }).code)) {
      return Response.json(
        { error: "The setup track record table doesn't exist yet: run supabase/setup-signals.sql in the Supabase SQL Editor." } satisfies ApiError,
        { status: 503, headers: noStore },
      );
    }
    console.error("[track-record]", err);
    return Response.json({ error: "The track record is unavailable right now. Try again in a minute." } satisfies ApiError, {
      status: 502,
      headers: noStore,
    });
  }
}
