/**
 * The engine's book: which setups the primary decision actually signals, replayed in time order.
 * The same code runs live (over the bars the server loaded) and in the backtest (over years of bars),
 * so what the dashboard and Telegram show is exactly what the backtest measures.
 *
 * At each moment a trigger bar closes, decide() sees the engine's still-open signals plus every setup
 * triggering at that moment. A new setup becomes a signal only when:
 *   - the decision selects it (routing, validation, same-move and conflict rules, decide.ts);
 *   - the loss guard isn't tripped: less than GUARD_CONFIG.maxDailyLossR lost today (UTC) on closed
 *     signals, and not GUARD_CONFIG.maxConsecutiveLosses losses in a row within the cooldown;
 *   - no signal on the OPPOSITE side is still open (the engine never hedges itself);
 *   - fewer than GUARD_CONFIG.maxOpenTrades signals are open.
 * A signal's exit is the close of the bar that touched its stop or target (the stop wins a tie), so the
 * guard only ever knows results that were known at that moment (no look-ahead).
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import { COSTS, GUARD_CONFIG } from "./config";
import { decide } from "./decide";
import type { Candle } from "../../types";
import type { Candidate, GuardState, StrategySetup, TrackedTrade } from "./types";

export interface BookEntry {
  tf: ChartTimeframe;
  candidate: Candidate;
  /** Unix seconds: when the trigger bar closed (the decision moment). */
  at: number;
  /** Unix seconds: when the exit bar closed; Infinity while open. */
  exitAt: number;
  /** Net R at the exit with fixed stop and target (commission and slippage off); null while open. */
  resultR: number | null;
}

/** Net R of a fixed stop / target exit. */
export function fixedResultR(s: StrategySetup, outcome: "target" | "stop"): number {
  const costs = (COSTS.commission + COSTS.slippage) / s.risk;
  return Math.round(((outcome === "target" ? s.rewardToRisk : -1) - costs) * 1000) / 1000;
}

/** A scanned candidate as a book entry, timed on its own chart's bars. */
export function toBookEntry(tf: ChartTimeframe, c: Candidate, bars: Candle[]): BookEntry {
  const period = TIMEFRAME_SECONDS[tf];
  const at = bars[c.index].time + period;
  const done = Number.isFinite(c.doneAt) && c.outcome !== null && bars[c.doneAt];
  return {
    tf,
    candidate: c,
    at,
    exitAt: done ? bars[c.doneAt].time + period : Infinity,
    resultR: done ? fixedResultR(c.setup, c.outcome!) : null,
  };
}

const DAY = 86400;

/** The guard at time t from the signals that had closed by then. */
export function guardAt(taken: BookEntry[], t: number): GuardState {
  const g = GUARD_CONFIG;
  const closed = taken.filter((x) => x.exitAt <= t && x.resultR !== null).sort((a, b) => a.exitAt - b.exitAt);
  const today = Math.floor(t / DAY);
  const todayR = Math.round(closed.filter((x) => Math.floor(x.exitAt / DAY) === today).reduce((s, x) => s + x.resultR!, 0) * 100) / 100;
  let lossStreak = 0;
  for (let k = closed.length - 1; k >= 0 && closed[k].resultR! < 0; k--) lossStreak++;
  const lastLoss = lossStreak ? closed[closed.length - 1].exitAt : -Infinity;
  const limits = { maxDailyLossR: g.maxDailyLossR, maxConsecutiveLosses: g.maxConsecutiveLosses };
  if (todayR <= -g.maxDailyLossR) {
    return { blocked: true, reason: `${Math.abs(todayR).toFixed(1)}R lost today (limit ${g.maxDailyLossR}R): no new signals until 00:00 UTC`, todayR, lossStreak, limits };
  }
  if (lossStreak >= g.maxConsecutiveLosses && t - lastLoss < g.streakCooldownHours * 3600) {
    return { blocked: true, reason: `${lossStreak} losing signals in a row: paused for ${g.streakCooldownHours} hours after the last loss`, todayR, lossStreak, limits };
  }
  return { blocked: false, reason: null, todayR, lossStreak, limits };
}

export interface BookResult {
  /** Every signal the engine gave, in order. */
  taken: BookEntry[];
  /** Setups the decision selected that weren't signalled, and why. */
  skipped: { id: string; at: number; reason: string }[];
}

export function runBook(entries: BookEntry[], spread: number): BookResult {
  const g = GUARD_CONFIG;
  const ordered = [...entries].sort((a, b) => a.at - b.at);
  const taken: BookEntry[] = [];
  const skipped: BookResult["skipped"] = [];
  const takenIds = new Set<string>();
  for (let i = 0; i < ordered.length; ) {
    const t = ordered[i].at;
    let j = i;
    while (j < ordered.length && ordered[j].at === t) j++;
    const batch = ordered.slice(i, j).filter((x) => !takenIds.has(x.candidate.setup.id));
    i = j;
    if (!batch.length) continue;
    const open = taken.filter((x) => x.exitAt > t);
    const guard = guardAt(taken, t);
    const decision = decide([...open.map((x) => x.candidate.setup), ...batch.map((x) => x.candidate.setup)], spread, { guard });
    if (guard.blocked) {
      const best = decide(batch.map((x) => x.candidate.setup), spread).selected;
      if (best) skipped.push({ id: best.id, at: t, reason: guard.reason ?? "risk guard" });
      continue;
    }
    const sel = decision.selected;
    if (!sel) continue;
    const entry = batch.find((x) => x.candidate.setup.id === sel.id);
    if (!entry) continue; // an open signal is still the best: nothing new
    if (open.some((x) => x.candidate.setup.side !== sel.side)) {
      skipped.push({ id: sel.id, at: t, reason: "A signal on the other side is still open." });
      continue;
    }
    if (open.length >= g.maxOpenTrades) {
      skipped.push({ id: sel.id, at: t, reason: `${open.length} signals already open (limit ${g.maxOpenTrades}).` });
      continue;
    }
    taken.push(entry);
    takenIds.add(sel.id);
  }
  return { taken, skipped };
}

/** An open signal's management state on its chart's closed bars (side space handled here). */
export function trackTrade(entry: BookEntry, bars: Candle[], closed: number): TrackedTrade {
  const s = entry.candidate.setup;
  const d = s.side === "long" ? 1 : -1;
  const risk = s.risk;
  let best = d * s.entry;
  for (let k = entry.candidate.index + 1; k < closed; k++) best = Math.max(best, d > 0 ? bars[k].high : -bars[k].low);
  const lastClose = closed > entry.candidate.index ? bars[closed - 1].close : s.entry;
  const currentR = Math.round(((d * lastClose - d * s.entry) / risk) * 100) / 100;
  const maxR = Math.round(((best - d * s.entry) / risk) * 100) / 100;
  const beAt = s.management.breakEvenAtR ?? 1;
  const breakEven = maxR >= beAt;
  const trail = s.management.trailAtr !== null && breakEven ? Math.round(d * (best - s.management.trailAtr * s.atr) * 100) / 100 : null;
  return { setup: s, currentR, maxR, breakEven, trailStop: trail };
}
