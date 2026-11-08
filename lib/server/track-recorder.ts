/**
 * Records signals into public.signals and resolves their outcomes.
 * Server-only (uses the secret key).
 *
 * The recorder never uses request input. It recomputes the signal from
 * server-side data in futures (GC=F) terms, so a visitor can't push crafted
 * prices into the track record. Outcomes are resolved against the same
 * futures candles, so entries, exits and results are internally consistent.
 */
import "server-only";
import { generateSignal } from "../signal/engine";
import {
  buildSignalRow,
  isOpen,
  normalizeRow,
  resolutionChanged,
  resolveSignal,
  shouldRecord,
  type SignalRow,
} from "../track-record";
import type { Candle } from "../types";
import { GOLD_TICKER, getGoldDaily, getGoldHourly, getGoldIntraday, getMacroSnapshot } from "./market-data";
import { getSupabaseAdmin } from "./supabase-admin";

/** At most one recording attempt per server instance in this window. */
const RECORD_EVERY_MS = 5 * 60_000;
let lastAttempt = 0;

/**
 * Record the current signal if it's a Buy/Sell and nothing open already
 * covers that direction. Safe to call often: throttled here, and the
 * table's unique (candle_time, direction) key rejects duplicates.
 */
export async function maybeRecordSignal(now = new Date()): Promise<void> {
  const admin = getSupabaseAdmin();
  if (!admin || now.getTime() - lastAttempt < RECORD_EVERY_MS) return;
  lastAttempt = now.getTime();

  // The track record follows day-trade mode only, so it stays one consistent series; scalp and
  // swing signals resolve on other timescales than the scoring in lib/track-record.ts.
  const [gold, daily, macro, m30] = await Promise.all([
    getGoldHourly(),
    getGoldDaily(),
    getMacroSnapshot(),
    getGoldIntraday("M30").catch(() => undefined),
  ]);
  const signal = generateSignal({ mode: "day", hourly: gold.candles, m30, daily, macro, now, shift: 0, candlesAsOf: gold.asOf });
  const { plan } = signal;
  if (plan.recommendation === "hold") return;

  // Bring open rows up to date first, so a long-expired one doesn't block a new signal.
  const { data: openRaw, error } = await admin.from("signals").select("*").in("outcome_status", ["pending", "active"]);
  if (error) throw new Error(`Track record read failed: ${error.message}`);
  const open = await resolveOpenSignals((openRaw ?? []).map(normalizeRow), now, { force: true });
  if (!shouldRecord(plan.direction, open.filter((r) => isOpen(r.outcome_status)))) return;

  // The last closed H1 candle: the data the levels were built from.
  const nowSec = now.getTime() / 1000;
  const closed = gold.candles.filter((c) => c.time + 3600 <= nowSec);
  const candleTime = (closed[closed.length - 1] ?? gold.candles[gold.candles.length - 1]).time;

  const row = buildSignalRow(plan, signal.score.total, new Date(candleTime * 1000).toISOString(), GOLD_TICKER);
  if (!row) return;
  const { error: insertError } = await admin
    .from("signals")
    .upsert(row, { onConflict: "candle_time,direction", ignoreDuplicates: true });
  // 23505: another instance just recorded an open signal in this direction (one-open-per-direction index).
  if (insertError && insertError.code !== "23505") throw new Error(`Track record write failed: ${insertError.message}`);
}

/** Daily bars for the period before hourly coverage starts, then hourly bars. */
function replayCandles(daily: Candle[], hourly: Candle[]): Candle[] {
  const firstHourly = hourly[0]?.time ?? Infinity;
  return [...daily.filter((c) => c.time + 86_400 <= firstHourly), ...hourly];
}

/** Resolution touches Yahoo and the database; once a minute per instance is plenty. */
const RESOLVE_EVERY_MS = 60_000;
let lastResolve = 0;

/**
 * Bring open signals up to date and save any change. Returns the rows as
 * they are after resolution. If candles can't be loaded, returns the rows
 * unchanged rather than failing the caller.
 */
export async function resolveOpenSignals(
  rows: SignalRow[],
  now = new Date(),
  { force = false }: { force?: boolean } = {},
): Promise<SignalRow[]> {
  const admin = getSupabaseAdmin();
  const open = rows.filter((r) => isOpen(r.outcome_status));
  if (!admin || open.length === 0) return rows;
  if (!force && now.getTime() - lastResolve < RESOLVE_EVERY_MS) return rows;
  lastResolve = now.getTime();

  let candles: Candle[];
  try {
    const [gold, daily] = await Promise.all([getGoldHourly(), getGoldDaily()]);
    candles = replayCandles(daily, gold.candles);
  } catch (err) {
    console.error("[track-record] candles unavailable, outcomes not updated:", err);
    return rows;
  }

  const updated = new Map<string, SignalRow>();
  await Promise.all(
    open.map(async (row) => {
      const next = resolveSignal(row, candles, now);
      if (!resolutionChanged(row, next)) return;
      // Compare-and-set on the status we read, so concurrent resolvers can't overwrite each other.
      const { data, error } = await admin
        .from("signals")
        .update(next)
        .eq("id", row.id)
        .eq("outcome_status", row.outcome_status)
        .select()
        .maybeSingle();
      if (error) console.error("[track-record] update failed:", error.message);
      else if (data) updated.set(row.id, normalizeRow(data));
    }),
  );
  return rows.map((r) => updated.get(r.id) ?? r);
}
