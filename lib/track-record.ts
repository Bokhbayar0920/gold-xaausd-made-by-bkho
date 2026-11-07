/**
 * Signal track record: how a recorded signal played out, and the stats.
 * Pure functions, shared by the history route and the tests.
 *
 * Scoring rules (conservative by design):
 *   - The entry works like a limit order: a long fills once a candle that
 *     starts after the signal was recorded trades at or below the entry
 *     price, a short at or above it. Filled at the entry price, never better.
 *   - After filling: target 1 first is a win, the stop first is a loss. In
 *     the fill candle only a stop counts (the order inside a candle is
 *     unknown), and a later candle touching both counts as a loss.
 *   - Not filled within 48 hours, or still running after 5 days: expired.
 *     Expired signals don't count toward the win rate. Deadlines are judged
 *     against the candles actually available, not the clock, so delayed
 *     data can't expire a signal that filled.
 */
import type { Candle, TradePlan } from "./types";

export type OutcomeStatus = "pending" | "active" | "win" | "loss" | "expired";
export type StoredVerdict = "strong_buy" | "buy" | "sell" | "strong_sell";

/** One row of public.signals (see supabase/schema.sql). */
export interface SignalRow {
  id: string;
  created_at: string;
  candle_time: string;
  verdict: StoredVerdict;
  direction: "long" | "short";
  score: number;
  conviction: number;
  entry_low: number;
  entry_high: number;
  entry_price: number;
  tp1: number;
  tp2: number;
  sl: number;
  price_basis: string;
  outcome_status: OutcomeStatus;
  filled_at: string | null;
  resolved_at: string | null;
  exit_price: number | null;
  r_multiple: number | null;
}

export type NewSignalRow = Omit<SignalRow, "id" | "created_at" | "outcome_status" | "filled_at" | "resolved_at" | "exit_price" | "r_multiple">;

export const FILL_WINDOW_HOURS = 48;
export const MAX_HOLD_HOURS = 120;
const HOUR_MS = 3_600_000;

export const isOpen = (s: OutcomeStatus) => s === "pending" || s === "active";

/** Postgres numeric can arrive as a string; normalise once. */
export function normalizeRow(raw: Record<string, unknown>): SignalRow {
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const r = raw as unknown as SignalRow;
  return {
    ...r,
    score: Number(r.score),
    conviction: Number(r.conviction),
    entry_low: Number(r.entry_low),
    entry_high: Number(r.entry_high),
    entry_price: Number(r.entry_price),
    tp1: Number(r.tp1),
    tp2: Number(r.tp2),
    sl: Number(r.sl),
    exit_price: num(r.exit_price),
    r_multiple: num(r.r_multiple),
  };
}

export type Resolution = Pick<SignalRow, "outcome_status" | "filled_at" | "resolved_at" | "exit_price" | "r_multiple">;

/**
 * Replay candles after the signal and return its current outcome.
 * `candles` may mix daily bars (older periods) and hourly bars; each bar
 * covers `time` to the next bar's time. Returns the row's fields unchanged
 * if nothing has happened yet.
 */
export function resolveSignal(row: SignalRow, candles: Candle[], now: Date, barSeconds = 3600): Resolution {
  const current: Resolution = {
    outcome_status: row.outcome_status,
    filled_at: row.filled_at,
    resolved_at: row.resolved_at,
    exit_price: row.exit_price,
    r_multiple: row.r_multiple,
  };
  if (!isOpen(row.outcome_status)) return current;

  const d = row.direction === "long" ? 1 : -1;
  const risk = Math.abs(row.entry_price - row.sl);
  const createdMs = Date.parse(row.created_at);
  // Only bars that start after the signal existed.
  const bars = candles.filter((c) => c.time * 1000 >= createdMs).sort((a, b) => a.time - b.time);

  let filledAtMs = row.filled_at ? Date.parse(row.filled_at) : null;
  const hitStop = (c: Candle) => (d > 0 ? c.low <= row.sl : c.high >= row.sl);
  const hitTarget = (c: Candle) => (d > 0 ? c.high >= row.tp1 : c.low <= row.tp1);
  const reachesEntry = (c: Candle) => (d > 0 ? c.low <= row.entry_price : c.high >= row.entry_price);
  const iso = (ms: number) => new Date(ms).toISOString();
  const resolved = (status: "win" | "loss", atMs: number, fillMs: number): Resolution => {
    const exit = status === "win" ? row.tp1 : row.sl;
    return {
      outcome_status: status,
      filled_at: iso(fillMs),
      resolved_at: iso(atMs),
      exit_price: exit,
      r_multiple: Math.round(((exit - row.entry_price) * d * 1000) / risk) / 1000,
    };
  };

  for (const c of bars) {
    const t = c.time * 1000;
    if (filledAtMs === null) {
      if (t > createdMs + FILL_WINDOW_HOURS * HOUR_MS) break;
      if (!reachesEntry(c)) continue;
      filledAtMs = t;
    }
    if (t < filledAtMs) continue;
    if (t > filledAtMs + MAX_HOLD_HOURS * HOUR_MS) break;
    if (hitStop(c)) return resolved("loss", t, filledAtMs);
    // Inside the fill candle the order is unknown, so only the stop counts there.
    if (t > filledAtMs && hitTarget(c)) return resolved("win", t, filledAtMs);
  }

  // Judge deadlines against the data, not the clock: Yahoo bars arrive late.
  const lastBar = bars[bars.length - 1];
  const coveredUntil = Math.min(now.getTime(), lastBar ? (lastBar.time + barSeconds) * 1000 : createdMs);
  if (filledAtMs === null) {
    const deadline = createdMs + FILL_WINDOW_HOURS * HOUR_MS;
    return coveredUntil > deadline ? { ...current, outcome_status: "expired", resolved_at: iso(deadline) } : current;
  }
  const holdDeadline = filledAtMs + MAX_HOLD_HOURS * HOUR_MS;
  if (coveredUntil > holdDeadline) {
    return { ...current, outcome_status: "expired", filled_at: iso(filledAtMs), resolved_at: iso(holdDeadline) };
  }
  return { ...current, outcome_status: "active", filled_at: iso(filledAtMs) };
}

/** True if a resolution differs from the stored row. Compares instants, not timestamp text. */
export function resolutionChanged(row: SignalRow, next: Resolution): boolean {
  const sameTime = (a: string | null, b: string | null) => (a === null || b === null ? a === b : Date.parse(a) === Date.parse(b));
  return (
    row.outcome_status !== next.outcome_status ||
    !sameTime(row.filled_at, next.filled_at) ||
    !sameTime(row.resolved_at, next.resolved_at) ||
    row.exit_price !== next.exit_price ||
    row.r_multiple !== next.r_multiple
  );
}

export interface TrackStats {
  total: number;
  wins: number;
  losses: number;
  open: number;
  expired: number;
  /** wins / (wins + losses), or null before any signal has resolved. */
  winRate: number | null;
  /** Average result per resolved trade, in multiples of risk. */
  avgR: number | null;
  totalR: number;
}

export function trackStats(rows: Pick<SignalRow, "outcome_status" | "r_multiple">[]): TrackStats {
  const wins = rows.filter((r) => r.outcome_status === "win");
  const losses = rows.filter((r) => r.outcome_status === "loss");
  const decided = [...wins, ...losses];
  const totalR = decided.reduce((s, r) => s + (r.r_multiple ?? 0), 0);
  return {
    total: rows.length,
    wins: wins.length,
    losses: losses.length,
    open: rows.filter((r) => isOpen(r.outcome_status)).length,
    expired: rows.filter((r) => r.outcome_status === "expired").length,
    winRate: decided.length ? wins.length / decided.length : null,
    avgR: decided.length ? totalR / decided.length : null,
    totalR,
  };
}

/**
 * The row the recorder stores for an actionable plan, or null for Hold.
 * Prices are rounded to cents to match the numeric(10,2) columns.
 */
export function buildSignalRow(
  plan: TradePlan,
  score: number,
  candleTimeIso: string,
  priceBasis: string,
): NewSignalRow | null {
  if (plan.recommendation === "hold") return null;
  const cents = (n: number) => Math.round(n * 100) / 100;
  return {
    candle_time: candleTimeIso,
    verdict: plan.recommendation,
    direction: plan.direction,
    score: Math.round(Math.max(-1, Math.min(1, score)) * 1000) / 1000,
    conviction: Math.max(0, Math.min(100, Math.round(plan.conviction))),
    entry_low: cents(plan.entryZone.low),
    entry_high: cents(plan.entryZone.high),
    entry_price: cents((plan.entryZone.low + plan.entryZone.high) / 2),
    tp1: cents(plan.takeProfit[0]),
    tp2: cents(plan.takeProfit[1]),
    sl: cents(plan.stopLoss),
    price_basis: priceBasis,
  };
}

/** Record a new signal only if nothing open already covers the same direction. */
export function shouldRecord(direction: "long" | "short", openRows: Pick<SignalRow, "direction" | "outcome_status">[]) {
  return !openRows.some((r) => r.direction === direction && isOpen(r.outcome_status));
}
