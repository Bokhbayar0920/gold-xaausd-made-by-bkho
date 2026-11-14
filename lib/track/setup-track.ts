/**
 * The Strict Trend setup track record: how a recorded setup played out, and the lifetime
 * statistics. Pure functions, shared by the recorder (lib/server/setup-recorder.ts), the API
 * (/api/track-record) and the tests.
 *
 * Scoring follows the engine's own rule (lib/signal/setups/engine.ts, step 4), on the levels as
 * they were published:
 *   - filled at the trigger close (the entry already includes the spread);
 *   - every bar after the trigger bar is checked; the first bar that touches the stop is a loss,
 *     the first that touches the target is a win; a bar touching both counts as the stop;
 *   - a win scores +R:R (reward ÷ risk, spread included), a loss −1R.
 * Nothing is filtered: every recorded setup counts, losses included, for every tier.
 */
import type { ChartTimeframe } from "../candles";
import type { SetupSignal, TimeframeAlignment } from "../tier/access";
import type { ActiveSetup, SetupPattern, SetupSide } from "../signal/setups/types";
import type { Candle } from "../types";

/**
 * Setups are recorded from this moment on (the track record's start). Earlier triggers that are
 * still inside the engine's lookback are not back-filled.
 */
export const TRACK_RECORD_START = "2026-11-14T00:00:00.000Z";

export type SetupOutcome = "open" | "win" | "loss";

/** One row of public.setup_signals (supabase/setup-signals.sql). */
export interface SetupSignalRow {
  id: string;
  side: SetupSide;
  pattern: SetupPattern;
  tf: ChartTimeframe;
  direction_tf: ChartTimeframe;
  triggered_at: string;
  entry: number;
  stop_loss: number;
  take_profit: number;
  reward_to_risk: number;
  spread: number;
  price_basis: string;
  breakdown: TimeframeAlignment[];
  outcome: SetupOutcome;
  resolved_at: string | null;
  r_multiple: number | null;
  recorded_at: string;
}

export type NewSetupSignalRow = Omit<SetupSignalRow, "recorded_at">;
export type Resolution = Pick<SetupSignalRow, "outcome" | "resolved_at" | "r_multiple">;

const cents = (n: number) => Math.round(n * 100) / 100;

/** Postgres numeric can arrive as a string; normalise once. */
export function normalizeSetupRow(raw: Record<string, unknown>): SetupSignalRow {
  const r = raw as unknown as SetupSignalRow;
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    ...r,
    entry: Number(r.entry),
    stop_loss: Number(r.stop_loss),
    take_profit: Number(r.take_profit),
    reward_to_risk: Number(r.reward_to_risk),
    spread: Number(r.spread),
    r_multiple: num(r.r_multiple),
    breakdown: Array.isArray(r.breakdown) ? r.breakdown : [],
  };
}

export function rowToSignal(r: SetupSignalRow): SetupSignal {
  return {
    id: r.id,
    side: r.side,
    pattern: r.pattern,
    tf: r.tf,
    directionTf: r.direction_tf,
    triggeredAt: new Date(r.triggered_at).toISOString(),
    entry: r.entry,
    stopLoss: r.stop_loss,
    takeProfit: r.take_profit,
    rewardToRisk: r.reward_to_risk,
    outcome: r.outcome,
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
    rMultiple: r.r_multiple,
    priceBasis: r.price_basis,
    breakdown: r.breakdown,
  };
}

/** The row for an engine setup, levels rounded to the cent (the numeric(10,2) columns). Still unresolved. */
export function newRowFromSetup(setup: ActiveSetup, spread: number, priceBasis: string, breakdown: TimeframeAlignment[]): NewSetupSignalRow {
  return {
    id: setup.id,
    side: setup.side,
    pattern: setup.pattern,
    tf: setup.tf,
    direction_tf: setup.directionTf,
    triggered_at: setup.triggeredAt,
    entry: cents(setup.levels.entry),
    stop_loss: cents(setup.levels.stopLoss),
    take_profit: cents(setup.levels.takeProfit),
    reward_to_risk: Math.round(setup.levels.rewardToRisk * 100) / 100,
    spread: Math.round(spread * 1000) / 1000,
    price_basis: priceBasis,
    breakdown,
    outcome: "open",
    resolved_at: null,
    r_multiple: null,
  };
}

/**
 * Replay the bars after the trigger against the stored levels. `bars` must be the setup's own
 * chart, oldest first. Returns null when the bars don't start early enough to cover the whole time
 * since the trigger (a touch could be missing), so the caller leaves the row as it is.
 */
export function replayOutcome(
  row: Pick<SetupSignalRow, "side" | "triggered_at" | "stop_loss" | "take_profit" | "reward_to_risk">,
  bars: readonly Candle[],
): Resolution | null {
  const triggerSec = Date.parse(row.triggered_at) / 1000;
  if (!Number.isFinite(triggerSec) || !bars.length || bars[0].time > triggerSec) return null;
  const long = row.side === "long";
  for (const c of bars) {
    // The bar that opens at the trigger close is the first one after the trigger bar.
    if (c.time < triggerSec) continue;
    const stop = long ? c.low <= row.stop_loss : c.high >= row.stop_loss;
    const target = long ? c.high >= row.take_profit : c.low <= row.take_profit;
    const at = new Date(c.time * 1000).toISOString();
    if (stop) return { outcome: "loss", resolved_at: at, r_multiple: -1 };
    if (target) return { outcome: "win", resolved_at: at, r_multiple: Math.round(row.reward_to_risk * 1000) / 1000 };
  }
  return { outcome: "open", resolved_at: null, r_multiple: null };
}

export interface LifetimeStats {
  /** Every recorded setup, open ones included. */
  totalSetups: number;
  wins: number;
  losses: number;
  open: number;
  /** wins ÷ (wins + losses); null before anything closed. */
  winRate: number | null;
  /** Sum of every closed setup's result, in R. */
  netR: number;
  /** Average result per closed setup, in R. */
  avgR: number | null;
  /** Gross R won ÷ gross R lost; null while there are no losses (or nothing closed). */
  profitFactor: number | null;
  grossWinR: number;
  grossLossR: number;
}

/** Lifetime statistics over every row passed in. The caller passes every row (no tier filter). */
export function lifetimeStats(rows: readonly Pick<SetupSignalRow, "outcome" | "r_multiple">[]): LifetimeStats {
  let wins = 0;
  let losses = 0;
  let open = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  for (const r of rows) {
    if (r.outcome === "win") {
      wins++;
      grossWinR += r.r_multiple ?? 0;
    } else if (r.outcome === "loss") {
      losses++;
      grossLossR += Math.abs(r.r_multiple ?? 1);
    } else open++;
  }
  const decided = wins + losses;
  const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
  const netR = round(grossWinR - grossLossR);
  return {
    totalSetups: rows.length,
    wins,
    losses,
    open,
    winRate: decided ? wins / decided : null,
    netR,
    avgR: decided ? round((grossWinR - grossLossR) / decided, 3) : null,
    profitFactor: grossLossR > 0 ? round(grossWinR / grossLossR) : null,
    grossWinR: round(grossWinR),
    grossLossR: round(grossLossR),
  };
}
