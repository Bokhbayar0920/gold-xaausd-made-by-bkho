/**
 * Backtesting the strategy modules on historical candles. Pure (the data loading lives in
 * scripts/backtest/multi-backtest.mts).
 *
 * No look-ahead: setups come from the modules' own scans, which only read bars up to the trigger
 * (tests/multi-engine.test.mts proves it by cutting the data). Only the trade's OUTCOME reads later
 * bars, as it must. The Strict Trend engine looks back 150 bars by design, so it's replayed with
 * the clock stepped forward in 25-bar windows (each setup credited to the first window that sees
 * it, i.e. what the live dashboard showed within 25 bars of the trigger).
 *
 * Fills and exits (real prices; the spread is already inside each entry):
 *   - every bar after the trigger, the stop is checked before the target (a bar touching both is
 *     a loss), like the live engine;
 *   - management changes (break-even, partial, trailing) take effect from the NEXT bar after the
 *     bar that earned them (no intrabar optimism);
 *   - costs: commission + slippage (COSTS) per trade, in price, subtracted from the result.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import { COSTS } from "./config";
import { decide } from "./decide";
import { MODULE_IMPLS, prepareCharts } from "./evaluate";
import type { ChartInput } from "./setup";
import { sessionLabel } from "./sessions";
import type { Bars, Candidate, Regime, StrategyId, StrategySetup } from "./types";
import { DIRECTION_TIMEFRAME, scanTimeframe } from "../setups/engine";
import { runBook, toBookEntry, type BookEntry } from "./book";
import { EXIT_CONFIG } from "./config";
import { manageTrade, type ExitKind, type MinuteSeries } from "./exits";
import { track } from "./setup";
import { strictSetup } from "./strict-trend";
import { annotate } from "./filters";

/** Bars the Strict Trend engine is given per backtest step (the live server loads 1,000-1,500). */
const STRICT_WINDOW_BARS = 1000;

export type ManagementMode = "fixed" | "breakeven" | "partial" | "trail";

export interface Trade {
  setup: StrategySetup;
  exitTime: number;
  exit: "target" | "stop" | "breakeven" | "trail" | "partial+stop" | "partial+target" | ExitKind;
  /** Result in R before commission and slippage (the spread is already inside the entry). */
  grossR: number;
  /** After commission and slippage. */
  netR: number;
  /** Seconds from the entry (trigger bar close) to the exit fill, when known. */
  holdSec?: number;
}

/** Simulate one candidate from its trigger to its exit. Null while still open at the end of the data. */
export function simulate(c: Candidate, bars: ChartInput["bars"], mode: ManagementMode, costs = COSTS.commission + COSTS.slippage): Trade | null {
  const s = c.setup;
  const d = s.side === "long" ? 1 : -1;
  // Side space: higher is better.
  const entry = d * s.entry;
  let stop = d * s.stopLoss;
  const target = d * s.takeProfit;
  const risk = entry - stop;
  if (!(risk > 0)) return null;
  const be = s.management.breakEvenAtR ?? 1;
  const partialAt = s.management.partialAtR ?? 1;
  const partialShare = mode === "partial" ? (s.management.partialShare ?? 0.5) : 0;
  const trail = mode === "trail" ? (s.management.trailAtr ?? 1.5) * s.atr : null;
  let realized = 0; // R already banked by a partial
  let open = 1; // share still open
  let armedBe = false;
  let armedPartial = false;
  let best = entry;
  let pendingStop: number | null = null;
  for (let k = c.index + 1; k < bars.length; k++) {
    const bar = bars[k];
    const hi = d > 0 ? bar.high : -bar.low;
    const lo = d > 0 ? bar.low : -bar.high;
    if (pendingStop !== null) {
      stop = Math.max(stop, pendingStop);
      pendingStop = null;
    }
    const exitAt = (price: number, kind: Trade["exit"]): Trade => {
      const grossR = realized + (open * (price - entry)) / risk;
      return { setup: s, exitTime: bar.time, exit: kind, grossR, netR: grossR - costs / risk };
    };
    if (lo <= stop) {
      const kind: Trade["exit"] = armedPartial ? "partial+stop" : stop >= entry - 1e-9 ? (trail !== null && stop > entry + 1e-9 ? "trail" : "breakeven") : "stop";
      return exitAt(stop, kind);
    }
    if (hi >= target) return exitAt(target, armedPartial ? "partial+target" : "target");
    // Earned this bar, effective from the next one.
    if (mode !== "fixed" && !armedBe && hi >= entry + be * risk) {
      armedBe = true;
      pendingStop = entry;
    }
    if (mode === "partial" && !armedPartial && partialShare > 0 && hi >= entry + partialAt * risk) {
      armedPartial = true;
      realized += partialShare * partialAt;
      open -= partialShare;
      pendingStop = Math.max(pendingStop ?? -Infinity, entry);
    }
    best = Math.max(best, hi);
    if (trail !== null && armedBe) pendingStop = Math.max(pendingStop ?? -Infinity, best - trail);
  }
  return null;
}

export interface Stats {
  trades: number;
  wins: number;
  losses: number;
  winRate: number | null;
  /** Sum of winning R ÷ sum of losing R (net). Null without losses. */
  profitFactor: number | null;
  /** Average net R per trade. */
  expectancy: number | null;
  /** Average R gross of commission/slippage. */
  grossExpectancy: number | null;
  netR: number;
  /** Planned reward-to-risk at entry. */
  avgPlannedRR: number | null;
  avgWinR: number | null;
  avgLossR: number | null;
  /** Deepest fall of cumulative net R from a peak. */
  maxDrawdownR: number;
  maxConsecutiveLosses: number;
  /** Average hours from entry to exit (trades that carry it). */
  avgHoldHours: number | null;
  /** Share of trades by exit kind (0-1). */
  exits: Record<string, number>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function stats(trades: Trade[]): Stats {
  const sorted = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  const wins = sorted.filter((t) => t.netR > 0);
  const losses = sorted.filter((t) => t.netR <= 0);
  const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);
  const winR = sum(wins.map((t) => t.netR));
  const lossR = -sum(losses.map((t) => t.netR));
  let cum = 0;
  let peak = 0;
  let dd = 0;
  let streak = 0;
  let maxStreak = 0;
  for (const t of sorted) {
    cum += t.netR;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
    streak = t.netR <= 0 ? streak + 1 : 0;
    maxStreak = Math.max(maxStreak, streak);
  }
  const n = sorted.length;
  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: n ? r2(wins.length / n) : null,
    profitFactor: lossR > 0 ? r2(winR / lossR) : null,
    expectancy: n ? r2(sum(sorted.map((t) => t.netR)) / n) : null,
    grossExpectancy: n ? r2(sum(sorted.map((t) => t.grossR)) / n) : null,
    netR: r2(cum),
    avgPlannedRR: n ? r2(sum(sorted.map((t) => t.setup.rewardToRisk)) / n) : null,
    avgWinR: wins.length ? r2(winR / wins.length) : null,
    avgLossR: losses.length ? r2(-lossR / losses.length) : null,
    maxDrawdownR: r2(dd),
    maxConsecutiveLosses: maxStreak,
    avgHoldHours: (() => {
      const hs = sorted.filter((t) => t.holdSec !== undefined).map((t) => t.holdSec! / 3600);
      return hs.length ? r2(sum(hs) / hs.length) : null;
    })(),
    exits: Object.fromEntries(
      [...new Set(sorted.map((t) => t.exit))].sort().map((k) => [k, r2(sorted.filter((t) => t.exit === k).length / n)]),
    ),
  };
}

export type Breakdown = Record<string, Stats>;

export function breakdown(trades: Trade[], key: (t: Trade) => string): Breakdown {
  const groups = new Map<string, Trade[]>();
  for (const t of trades) groups.set(key(t), [...(groups.get(key(t)) ?? []), t]);
  return Object.fromEntries([...groups.entries()].sort().map(([k, ts]) => [k, stats(ts)]));
}

export const bySide = (ts: Trade[]) => breakdown(ts, (t) => t.setup.direction);
export const byTf = (ts: Trade[]) => breakdown(ts, (t) => t.setup.tf);
export const byRegime = (ts: Trade[]) => breakdown(ts, (t) => t.setup.regime);
export const bySession = (ts: Trade[]) => breakdown(ts, (t) => sessionLabel(t.setup.triggerBarTime));

/** Every candidate of a module on every one of its charts, over the whole history (no look-ahead in the setups). */
export function historicalCandidates(
  strategy: StrategyId,
  tfs: ChartTimeframe[],
  charts: Partial<Record<ChartTimeframe, ChartInput>>,
  spread: number,
  warmup: number,
): { tf: ChartTimeframe; candidate: Candidate }[] {
  const out: { tf: ChartTimeframe; candidate: Candidate }[] = [];
  for (const tf of tfs) {
    const chart = charts[tf];
    if (!chart) continue;
    const htfTf = DIRECTION_TIMEFRAME[tf];
    const htf = htfTf ? charts[htfTf] : undefined;
    if (strategy === "strict-trend") {
      // The engine scans the last 150 bars of what it's given and recomputes its indicators each call:
      // like the live server (which loads ~1,000-1,500 bars), it gets a 1,000-bar window ending at the
      // clock, stepped forward 25 bars at a time. Each setup is credited to the first window that sees
      // it; its outcome is tracked on the full history afterwards.
      const dirTf = DIRECTION_TIMEFRAME[tf];
      const dir = dirTf ? charts[dirTf] : undefined;
      if (!dirTf || !dir) continue;
      const period = TIMEFRAME_SECONDS[tf];
      const step = 25;
      const seen = new Set<string>();
      let dirEnd = 0;
      for (let w = warmup + step; w <= chart.closed; w += step) {
        const end = Math.min(w, chart.closed);
        const lo = Math.max(0, end - STRICT_WINDOW_BARS);
        const slice = chart.bars.slice(lo, end + 1);
        const nowSec = end < chart.bars.length ? chart.bars[end].time : chart.bars[end - 1].time + period;
        while (dirEnd < dir.bars.length && dir.bars[dirEnd].time <= nowSec) dirEnd++;
        const dirSlice = dir.bars.slice(Math.max(0, dirEnd - STRICT_WINDOW_BARS), dirEnd);
        const { candidates } = scanTimeframe(tf, slice, dirTf, dirSlice, nowSec, spread);
        for (const c of candidates) {
          const index = c.index + lo;
          if (index < w - step) continue;
          const cand = strictSetup(c, index, chart, dirTf);
          if (seen.has(cand.setup.id)) continue;
          seen.add(cand.setup.id);
          const d = cand.setup.side === "long" ? 1 : -1;
          const { doneAt, outcome } = track(chart.pair[cand.setup.side].b, index, d * cand.setup.stopLoss, d * cand.setup.takeProfit);
          out.push({ tf, candidate: annotate({ ...cand, doneAt, outcome }, tf, charts) });
        }
      }
    } else {
      for (const c of MODULE_IMPLS[strategy].scan({ ...chart, htf, from: warmup, spread }).candidates) out.push({ tf, candidate: annotate(c, tf, charts) });
    }
  }
  return out;
}

export interface Simulated {
  candidate: Candidate;
  tf: ChartTimeframe;
  trade: Trade | null;
}

export function simulateAll(list: { tf: ChartTimeframe; candidate: Candidate }[], charts: Partial<Record<ChartTimeframe, ChartInput>>, mode: ManagementMode): Simulated[] {
  return list.map(({ tf, candidate }) => ({ candidate, tf, trade: simulate(candidate, charts[tf]!.bars, mode) }));
}

/**
 * A combined system replayed in time order with the live decision engine (decide.ts): at each
 * trigger, the setups still running from earlier (taken trades) plus every candidate triggering at
 * that same moment are put to decide(); a candidate is taken only if it's among the decision's
 * signals (routed, validated, not a duplicate of a running move, not in an unresolved conflict).
 */
export function replaySystem(sims: Simulated[], spread: number): Simulated[] {
  const closeTime = (s: Simulated) => s.candidate.setup.triggerBarTime + TIMEFRAME_SECONDS[s.tf];
  const ordered = [...sims].sort((a, b) => closeTime(a) - closeTime(b));
  const taken: Simulated[] = [];
  for (let i = 0; i < ordered.length; ) {
    const t = closeTime(ordered[i]);
    let j = i;
    while (j < ordered.length && closeTime(ordered[j]) === t) j++;
    const batch = ordered.slice(i, j);
    const running = taken.filter((x) => x.trade !== null && x.trade.exitTime > t);
    const decision = decide([...running.map((x) => x.candidate.setup), ...batch.map((x) => x.candidate.setup)], spread);
    const ok = new Set(decision.signals.map((s) => s.id));
    const runningIds = new Set(running.map((x) => x.candidate.setup.id));
    for (const b of batch) if (ok.has(b.candidate.setup.id) && !runningIds.has(b.candidate.setup.id)) taken.push(b);
    i = j;
  }
  return taken;
}

/**
 * The primary engine's signals over history: exactly the live book (book.ts) — decision, loss guard,
 * no hedging, at most 2 open — replayed on every candidate.
 */
export function replayBook(sims: Simulated[], charts: Partial<Record<ChartTimeframe, ChartInput>>, spread: number): Simulated[] {
  const byId = new Map(sims.map((x) => [x.candidate.setup.id, x]));
  const entries = sims.map((x) => toBookEntry(x.tf, x.candidate, charts[x.tf]!.bars));
  return runBook(entries, spread).taken.map((e) => byId.get(e.candidate.setup.id)!);
}

/**
 * Every candidate simulated with exit management (exits.ts manageTrade): stops / targets on 1-minute
 * bars, management decisions at the signal chart's closes, market exits at the next minute's open.
 * `rules`: which management rules run (FIXED_EXITS = the original fixed stop and target).
 */
export function simulateManagedAll(
  list: { tf: ChartTimeframe; candidate: Candidate }[],
  charts: Partial<Record<ChartTimeframe, ChartInput>>,
  minutes: MinuteSeries | undefined,
  rules: typeof EXIT_CONFIG.rules,
): Simulated[] {
  return list.map(({ tf, candidate }) => {
    const chart = charts[tf]!;
    const s = candidate.setup;
    const r = manageTrade(
      { setup: s, x: chart.pair[s.side], regime: chart.regime, index: candidate.index, bars: chart.bars, period: TIMEFRAME_SECONDS[tf], closed: chart.closed },
      rules,
      minutes,
    );
    const entryAt = chart.bars[candidate.index].time + TIMEFRAME_SECONDS[tf];
    const trade: Trade | null =
      r.exit === null ? null : { setup: s, exitTime: r.time!, exit: r.exit, grossR: r.grossR!, netR: r.netR!, holdSec: r.time! - entryAt };
    return { candidate, tf, trade };
  });
}

/** The primary engine's signals with each trade's own (managed) exit time and result driving the book. */
export function replayBookTrades(sims: Simulated[], charts: Partial<Record<ChartTimeframe, ChartInput>>, spread: number): Simulated[] {
  const byId = new Map(sims.map((x) => [x.candidate.setup.id, x]));
  const entries: BookEntry[] = sims.map((x) => ({
    tf: x.tf,
    candidate: x.candidate,
    at: charts[x.tf]!.bars[x.candidate.index].time + TIMEFRAME_SECONDS[x.tf],
    exitAt: x.trade ? x.trade.exitTime : Infinity,
    resultR: x.trade ? x.trade.netR : null,
  }));
  return runBook(entries, spread).taken.map((e) => byId.get(e.candidate.setup.id)!);
}

/** Only the routed, validated setups of a list (each judged on its own, no portfolio interaction). */
export function routedAndValid(sims: Simulated[], spread: number): Simulated[] {
  return sims.filter((s) => decide([s.candidate.setup], spread).signals.length === 1);
}

export { prepareCharts };
export type { Bars, Regime };
