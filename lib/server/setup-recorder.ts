/**
 * Records every Strict Trend setup into public.setup_signals and scores it. Server-only.
 *
 * Like the signal recorder (track-recorder.ts), it never uses request input: it loads the broker's
 * MT5 candles itself and runs the engine's own per-chart scan (lib/signal/setups/engine.ts
 * scanTimeframe: the same detectors, gates, guardrails and levels the dashboard shows; the engine is
 * not modified). Only on MT5 data: while the bridge is down nothing is recorded or scored, the same
 * as setup alerts (the Yahoo backup is delayed futures, a different price series).
 *
 * Each run:
 *   1. every trigger in the scan's lookback (running or already closed, so a setup that hit its stop
 *      between two runs is still recorded: losses can't slip through) from TRACK_RECORD_START on,
 *      that isn't in the table yet, is inserted with its levels as published and its 8-chart
 *      alignment at the trigger;
 *   2. every open row is replayed on its own chart's bars against its stored levels
 *      (lib/track/setup-track.ts replayOutcome) and closed as a win or a loss once touched.
 * The table's trigger (supabase/setup-signals.sql) refuses any other change, and every delete.
 *
 * Runs after /api/signal and /api/track-record responses and from the background job, at most once
 * a minute per server instance.
 */
import "server-only";
import { CHART_TIMEFRAMES, type ChartTimeframe } from "../candles";
import { DIRECTION_TIMEFRAME, SETUP_RULES, TRADE_TIMEFRAMES, scanTimeframe } from "../signal/setups/engine";
import { alignmentAt, alignmentContext } from "../track/alignment";
import {
  TRACK_RECORD_START,
  newRowFromSetup,
  normalizeSetupRow,
  replayOutcome,
  type NewSetupSignalRow,
  type SetupSignalRow,
} from "../track/setup-track";
import type { Candle } from "../types";
import { priceBasisOf } from "./market-data";
import { BridgeError, getCandles, getTick, liveSpread, mt5Configured } from "./mt5";
import { getSupabaseAdmin } from "./supabase-admin";

const RECORD_EVERY_MS = 60_000;
let lastRun = 0;
let running: Promise<RecordResult> | null = null;

export interface RecordResult {
  status: "recorded" | "throttled" | "no-database" | "no-mt5" | "no-table" | "failed";
  inserted?: number;
  resolved?: number;
  reason?: string;
}

/** Every trading chart once (15m is in scalp and day). */
const TRADING_CHARTS: ChartTimeframe[] = [...new Set(Object.values(TRADE_TIMEFRAMES).flat())];

const isMissingTable = (code?: string) => code === "PGRST205" || code === "42P01";

/** Throttled: safe to call on every request. Never throws. */
export function maybeRecordSetups(now = new Date(), { force = false }: { force?: boolean } = {}): Promise<RecordResult> {
  if (running) return running;
  if (!force && now.getTime() - lastRun < RECORD_EVERY_MS) return Promise.resolve({ status: "throttled" });
  lastRun = now.getTime();
  running = recordSetups(now)
    .catch((err): RecordResult => {
      console.error("[setup-track]", err instanceof Error ? err.message : err);
      return { status: "failed", reason: err instanceof Error ? err.message : String(err) };
    })
    .finally(() => {
      running = null;
    });
  return running;
}

async function loadBars(): Promise<{ bars: Partial<Record<ChartTimeframe, Candle[]>>; spread: number }> {
  const [tick, ...loaded] = await Promise.all([
    getTick(),
    ...CHART_TIMEFRAMES.map((tf) =>
      getCandles(tf).catch((err) => {
        // A bridge failure stops the run (no mixing of partial data); any other chart error just skips that chart.
        if (err instanceof BridgeError) throw err;
        console.warn(`[setup-track] ${tf} candles unavailable:`, err instanceof Error ? err.message : err);
        return undefined;
      }),
    ),
  ]);
  const bars: Partial<Record<ChartTimeframe, Candle[]>> = {};
  CHART_TIMEFRAMES.forEach((tf, i) => {
    if (loaded[i]?.length) bars[tf] = loaded[i];
  });
  return { bars, spread: liveSpread(tick, SETUP_RULES.spread) };
}

async function recordSetups(now: Date): Promise<RecordResult> {
  const admin = getSupabaseAdmin();
  if (!admin) return { status: "no-database" };
  if (!mt5Configured) return { status: "no-mt5", reason: "The MT5 bridge isn't set up." };

  let data: Awaited<ReturnType<typeof loadBars>>;
  try {
    data = await loadBars();
  } catch (err) {
    if (err instanceof BridgeError) return { status: "no-mt5", reason: err.message };
    throw err;
  }
  const { bars, spread } = data;
  const basis = priceBasisOf("mt5");
  const nowSec = Math.floor(now.getTime() / 1000);
  const startMs = Date.parse(TRACK_RECORD_START);
  const ctx = alignmentContext(bars);

  // 1. Every trigger in each chart's lookback, from the track record's start.
  const found = new Map<string, NewSetupSignalRow>();
  for (const tf of TRADING_CHARTS) {
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    const b = bars[tf];
    const d = bars[dirTf];
    if (!b?.length || !d?.length) continue;
    const { candidates } = scanTimeframe(tf, b, dirTf, d, nowSec, spread);
    for (const c of candidates) {
      const at = Date.parse(c.setup.triggeredAt);
      if (at < startMs || found.has(c.setup.id)) continue;
      const row = newRowFromSetup(c.setup, spread, basis, alignmentAt(ctx, c.setup.side, at));
      // Scored now on its stored (cent-rounded) levels, like every later update.
      const res = replayOutcome(row, b);
      found.set(c.setup.id, res ? { ...row, ...res } : row);
    }
  }

  // Which of them are already recorded (their stored levels stay; only open ones get scored below).
  const ids = [...found.keys()];
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: rows, error } = await admin.from("setup_signals").select("id").in("id", ids.slice(i, i + 200));
    if (error) {
      if (isMissingTable(error.code)) return { status: "no-table", reason: "Run supabase/setup-signals.sql." };
      throw new Error(`setup_signals read failed: ${error.message}`);
    }
    for (const r of rows ?? []) known.add(r.id as string);
  }
  const fresh = ids.filter((id) => !known.has(id)).map((id) => found.get(id)!);
  let inserted = 0;
  if (fresh.length) {
    const { data: rows, error } = await admin.from("setup_signals").upsert(fresh, { onConflict: "id", ignoreDuplicates: true }).select("id");
    if (error) {
      if (isMissingTable(error.code)) return { status: "no-table", reason: "Run supabase/setup-signals.sql." };
      throw new Error(`setup_signals insert failed: ${error.message}`);
    }
    inserted = rows?.length ?? 0;
  }

  // 2. Score every open row on its own chart, against its stored levels.
  const { data: openRaw, error: openError } = await admin.from("setup_signals").select("*").eq("outcome", "open").eq("price_basis", basis);
  if (openError) throw new Error(`setup_signals open read failed: ${openError.message}`);
  let resolved = 0;
  for (const raw of openRaw ?? []) {
    const row: SetupSignalRow = normalizeSetupRow(raw);
    const b = bars[row.tf];
    if (!b?.length) continue;
    const res = replayOutcome(row, b);
    if (!res || res.outcome === "open") continue;
    // Compare-and-set on "open", so two instances can't both close it (the second matches nothing).
    const { error } = await admin.from("setup_signals").update(res).eq("id", row.id).eq("outcome", "open");
    if (error) console.error("[setup-track] update failed:", row.id, error.message);
    else resolved++;
  }

  if (inserted || resolved) console.info(JSON.stringify({ event: "setup-track.run", inserted, resolved }));
  return { status: "recorded", inserted, resolved };
}
