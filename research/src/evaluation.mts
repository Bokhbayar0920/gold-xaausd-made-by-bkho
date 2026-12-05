// Phase 03 evaluation core (pure functions; the file-reading script is run-evaluation.mts). It turns first-observed ledger
// records into simulated trades on DEVELOPMENT bars only, then summarises them. Counts, distributions, expectancy,
// profit factor, drawdown and a week-cluster bootstrap. Nothing here ranks anything.
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import { simulateV2, type CostModelV2, type ResultV2 } from "./execution2.mts";
import type { Series } from "./feed.mts";
import type { SetupRecord } from "./ledger.mts";
import { PROTOCOL_V2 } from "./protocol2.mts";
import { clusterBootstrap, maxDrawdown, mean, profitFactor, quantile, weekOf, wilson } from "./stats.mts";

export interface Trade {
  id: string;
  side: "long" | "short";
  pattern: string;
  triggerBarTime: number;
  exitTime: number | null;
  result: ResultV2;
}

/** Simulate every record under one cost model. `dev` must be a developmentSeries(): the sealed bars are not in it. */
export function simulateRecords(records: SetupRecord[], dev: Series, cutSec: number, cost: CostModelV2, horizon: number = PROTOCOL_V2.horizonBars): Trade[] {
  const period = TIMEFRAME_SECONDS[dev.tf];
  const index = new Map<number, number>();
  dev.candles.forEach((c, k) => index.set(c.time, k));
  const out: Trade[] = [];
  for (const rec of records) {
    const i = index.get(rec.triggerBarTime);
    const result =
      i === undefined
        ? ({ outcome: "censored", fillPrice: null, exitPrice: null, r: null, exitIndex: null, gap: false, markR: null } as ResultV2)
        : simulateV2(rec, dev.candles, i, cost, { period, cutSec, horizon });
    out.push({
      id: rec.id,
      side: rec.side,
      pattern: rec.pattern,
      triggerBarTime: rec.triggerBarTime,
      exitTime: result.exitIndex === null ? null : dev.candles[result.exitIndex].time + period,
      result,
    });
  }
  return out;
}

const round = (v: number | null, d = 4) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

const BINS: [string, number, number][] = [
  ["<= -1.5R", -Infinity, -1.5],
  ["-1.5R to -1.05R", -1.5, -1.05],
  ["-1.05R to -0.5R", -1.05, -0.5],
  ["-0.5R to 0", -0.5, 0],
  ["0 to 0.5R", 0, 0.5],
  ["0.5R to 1R", 0.5, 1],
  ["1R to 2R", 1, 2],
  ["> 2R", 2, Infinity],
];

export function summarizeTrades(trades: Trade[], withDistribution: boolean) {
  const count = (o: ResultV2["outcome"]) => trades.filter((t) => t.result.outcome === o).length;
  const resolved = trades.filter((t) => t.result.r !== null);
  const r = resolved.map((t) => t.result.r as number);
  const weeks = resolved.map((t) => weekOf(t.triggerBarTime));
  const open = trades.filter((t) => t.result.outcome === "open");
  const wins = r.filter((v) => v > 0).length;
  const enough = resolved.length >= PROTOCOL_V2.minResolvedForInference;
  const { reps, seed } = PROTOCOL_V2.bootstrap;
  const sorted = [...r].sort((a, b) => a - b);
  // Drawdown path: resolved trades in the order they closed. Trades overlap, so this is a sum-of-R path, not an account curve.
  const byExit = [...resolved].sort((a, b) => (a.exitTime! - b.exitTime!) || (a.id < b.id ? -1 : 1)).map((t) => t.result.r as number);
  const markAll = [...r, ...open.map((t) => t.result.markR as number)];
  const base = {
    setups: trades.length,
    resolved: resolved.length,
    target: count("target"),
    stop: count("stop"),
    open: count("open"),
    censored: count("censored"),
    invalid: count("invalid"),
    gapExits: resolved.filter((t) => t.result.gap).length,
    gapLossesBeyond1R: resolved.filter((t) => t.result.gap && (t.result.r as number) < -1).length,
    weeks: new Set(weeks).size,
    inference: enough ? "counts, distribution and intervals reported; still a small, overlapping, simulated sample" : `fewer than ${PROTOCOL_V2.minResolvedForInference} resolved trades: counts and distribution only, no inference`,
  };
  if (!resolved.length) return { ...base, expectancyR: null };
  const ci = enough ? clusterBootstrap(r, weeks, reps, seed, mean) : { lo: null, hi: null };
  const pfCi = enough ? clusterBootstrap(r, weeks, reps, seed + 1, profitFactor) : { lo: null, hi: null };
  const [wLo, wHi] = wilson(wins, resolved.length);
  return {
    ...base,
    expectancyR: round(mean(r)),
    expectancyR95: enough ? [round(ci.lo), round(ci.hi)] : null,
    medianR: round(quantile(sorted, 0.5)),
    winRate: round(wins / resolved.length),
    winRate95Wilson: enough ? [round(wLo), round(wHi)] : null,
    profitFactor: round(profitFactor(r)),
    profitFactor95: enough ? [round(pfCi.lo), round(pfCi.hi)] : null,
    maxDrawdownR: round(maxDrawdown(byExit)),
    totalR: round(r.reduce((s, v) => s + v, 0)),
    expectancyIfOpenMarkedR: open.length ? round(mean(markAll)) : null,
    ...(withDistribution
      ? {
          quantilesR: { min: round(sorted[0]), p05: round(quantile(sorted, 0.05)), p25: round(quantile(sorted, 0.25)), p50: round(quantile(sorted, 0.5)), p75: round(quantile(sorted, 0.75)), p95: round(quantile(sorted, 0.95)), max: round(sorted[sorted.length - 1]) },
          histogramR: Object.fromEntries(BINS.map(([name, lo, hi]) => [name, r.filter((v) => v > lo && v <= hi).length])),
        }
      : {}),
  };
}

/** Share of `b`'s trades that start while a same-side trade of `a` is still open: a measure of how far two charts overlap. */
export function overlapShare(a: Trade[], b: Trade[]): number | null {
  const open = a.filter((t) => t.result.r !== null && t.exitTime !== null);
  const mine = b.filter((t) => t.result.r !== null);
  if (!mine.length) return null;
  const hit = mine.filter((t) => open.some((o) => o.side === t.side && o.triggerBarTime <= t.triggerBarTime && t.triggerBarTime < o.exitTime!)).length;
  return Math.round((hit / mine.length) * 1000) / 1000;
}
