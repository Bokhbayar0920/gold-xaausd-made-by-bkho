// Shared pieces of the book-strategy evaluation (PROTOCOL.md): data, gates, bracket simulation, bootstrap and null.
// Offline research on demo-feed history: not verified trading performance.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import type { Candle } from "../../lib/types.ts";
import { mirror } from "../../lib/signal/setups/ta.ts";
import { timeBlocked } from "../../lib/signal/live/engine.ts";
import { LIVE_RULES as R } from "../../lib/signal/live/rules.ts";
import { loadSeries } from "../../research/src/feed.mts";
import { rng, summarize, type Trade } from "../live-rules/replay.mts";
import { features, STRATEGIES, type Feat } from "./strategies.mts";

export const HERE = new URL("./", import.meta.url);
export const cut: number = JSON.parse(readFileSync(new URL("../../research/reports/oos-seal.json", import.meta.url), "utf8")).cutEpoch;
export const protocolHash = createHash("sha256").update(readFileSync(new URL("PROTOCOL.md", HERE))).digest("hex");
export const utc = (y: number) => Date.UTC(y, 0, 1) / 1000;
export const SEG = { S1: [utc(2010), utc(2017)], S2: [utc(2017), utc(2021)], DEV: [utc(2010), utc(2021)], S3: [utc(2021), cut + 1] } as const;
export type Seg = keyof typeof SEG;
export const WARM = 210; // SMA200 needs 200 closed bars; every strategy starts here so the samples are comparable
export const K = STRATEGIES.length;
export const ALPHA = 0.05 / K;
export const CHARTS: ChartTimeframe[] = ["1H", "4H", "1D"];

export interface T { tf: ChartTimeframe; side: "long" | "short"; time: number; exitTime: number; r: number; risk: number; riskAtr: number; exit: "stop" | "target" | "book"; hold?: number }
export interface Ctx { tf: ChartTimeframe; period: number; n: number; f: Record<"long" | "short", Feat>; blocked: boolean[] }

export const ctxs = {} as Record<ChartTimeframe, Ctx>;
for (const tf of CHARTS) {
  const period = TIMEFRAME_SECONDS[tf];
  const bars: Candle[] = loadSeries(tf).candles.filter((c: Candle) => c.time + period <= cut);
  ctxs[tf] = {
    tf,
    period,
    n: bars.length,
    f: { long: features(bars), short: features(mirror(bars)) },
    blocked: bars.map((c: Candle) => timeBlocked(tf, c.time + period) !== null),
  };
}

/** The product's gates (engine.ts price()): risk 0.5-4 ATR, spread <= 20% of the risk and <= 0.5 ATR. */
export const admit = (atr: number, risk: number, spread: number) =>
  atr > 0 && risk >= R.minRiskAtr * atr && risk <= R.maxRiskAtr * atr && spread <= R.maxSpreadRiskShare * risk && spread <= R.maxSpreadAtr * atr;

/** A fixed bracket (stop, 2R target) from bar i's close; null when unresolved by the end of the data. */
export function bracket(b: Candle[], i: number, stop: number, spread: number): { k: number; r: number; exit: "stop" | "target" } | null {
  const fill = b[i].close + spread;
  const risk = fill - stop;
  const target = fill + R.minRewardToRisk * risk;
  for (let k = i + 1; k < b.length; k++) {
    const c = b[k];
    if (c.low <= stop) return { k, r: (Math.min(stop, c.open) - fill) / risk, exit: "stop" };
    if (c.high >= target) return { k, r: R.minRewardToRisk, exit: "target" };
  }
  return null;
}

export function runOne(ctx: Ctx, detect: (f: Feat, i: number) => number | null, spread: number): T[] {
  const out: T[] = [];
  for (let i = WARM; i < ctx.n; i++) {
    if (ctx.blocked[i]) continue;
    for (const side of ["long", "short"] as const) {
      const f = ctx.f[side];
      const stop = detect(f, i);
      if (stop === null || !Number.isFinite(stop)) continue;
      const risk = f.b[i].close + spread - stop;
      if (!admit(f.atr[i], risk, spread)) continue;
      const res = bracket(f.b, i, stop, spread);
      if (!res) return out; // unresolved at the end of the data: censored
      out.push({ tf: ctx.tf, side, time: f.b[i].time + ctx.period, exitTime: f.b[res.k].time, r: res.r, risk, riskAtr: risk / f.atr[i], exit: res.exit });
      i = res.k;
      break;
    }
  }
  return out;
}

/** L3 with the book's own exit (Lien: leave when the perfect order no longer holds; no target): information only, not RR >= 2. */
export function perfectOrderBookExit(ctx: Ctx, spread: number): T[] {
  const out: T[] = [];
  const det = STRATEGIES.find((s) => s.id === "L3")!.detect;
  for (let i = WARM; i < ctx.n; i++) {
    if (ctx.blocked[i]) continue;
    for (const side of ["long", "short"] as const) {
      const f = ctx.f[side];
      const stop = det(f, i);
      if (stop === null) continue;
      const fill = f.b[i].close + spread;
      const risk = fill - stop;
      if (!admit(f.atr[i], risk, spread)) continue;
      let done: { k: number; px: number; exit: "stop" | "book" } | null = null;
      for (let k = i + 1; k < ctx.n && !done; k++) {
        if (f.b[k].low <= stop) done = { k, px: Math.min(stop, f.b[k].open), exit: "stop" };
        else if (!f.stack[k] && k + 1 < ctx.n) done = { k: k + 1, px: f.b[k + 1].open, exit: "book" };
      }
      if (!done) return out;
      out.push({ tf: ctx.tf, side, time: f.b[i].time + ctx.period, exitTime: f.b[done.k].time, r: (done.px - fill) / risk, risk, riskAtr: risk / f.atr[i], exit: done.exit, hold: done.k - i });
      i = done.k;
      break;
    }
  }
  return out;
}

export const inSeg = (t: T, s: Seg) => t.time >= SEG[s][0] && t.time < SEG[s][1];
export const asTrades = (ts: T[]) => ts.map((t) => ({ ...t, type: "x", plannedRr: 2, fill: 0, stop: 0, target: 0, exit: t.exit === "book" ? "invalidation" : t.exit }) as unknown as Trade);
export const sum = (ts: T[]) => summarize(asTrades(ts), 10000);

export const monthKey = (sec: number) => {
  const d = new Date(sec * 1000);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};
/** One-sided lower bound of the mean R at `alpha` from a month-clustered bootstrap (same method as summarize()). */
export function lowerAt(ts: T[], alpha: number, resamples = 10000, seed = 20261208): number | null {
  const byMonth = new Map<number, { s: number; c: number }>();
  for (const t of ts) {
    const m = byMonth.get(monthKey(t.time)) ?? { s: 0, c: 0 };
    m.s += t.r;
    m.c += 1;
    byMonth.set(monthKey(t.time), m);
  }
  const months = [...byMonth.values()];
  if (ts.length < 2 || months.length < 2) return null;
  const rand = rng(seed);
  const means: number[] = [];
  for (let b = 0; b < resamples; b++) {
    let s = 0;
    let c = 0;
    for (let k = 0; k < months.length; k++) {
      const m = months[Math.floor(rand() * months.length)];
      s += m.s;
      c += m.c;
    }
    means.push(s / c);
  }
  means.sort((a, b) => a - b);
  return means[Math.floor(alpha * resamples)];
}

/** Matched random-entry null: each trade's side, chart and stop distance (in ATR) at a random admissible bar of the segment. */
export function nullP(ts: T[], seg: Seg, spread: number, reps = 500, seed = 77): { p: number; nullMean: number } {
  const pool: Record<string, number[]> = {};
  for (const tf of CHARTS) {
    const c = ctxs[tf];
    pool[tf] = [];
    for (let i = WARM; i < c.n - 1; i++) {
      const t = c.f.long.b[i].time + c.period;
      if (!c.blocked[i] && t >= SEG[seg][0] && t < SEG[seg][1]) pool[tf].push(i);
    }
  }
  const obs = ts.reduce((a, t) => a + t.r, 0) / ts.length;
  const rand = rng(seed);
  const reps_: number[] = [];
  for (let r = 0; r < reps; r++) {
    let total = 0;
    for (const t of ts) {
      const c = ctxs[t.tf];
      const p = pool[t.tf];
      for (let tries = 0; tries < 50; tries++) {
        const i = p[Math.floor(rand() * p.length)];
        const f = c.f[t.side];
        const risk = t.riskAtr * f.atr[i];
        if (!admit(f.atr[i], risk, spread)) continue;
        const res = bracket(f.b, i, f.b[i].close + spread - risk, spread);
        if (!res) continue;
        total += res.r;
        break;
      }
    }
    reps_.push(total / ts.length);
  }
  return { p: (reps_.filter((m) => m >= obs).length + 1) / (reps + 1), nullMean: reps_.reduce((a, b) => a + b, 0) / reps };
}

