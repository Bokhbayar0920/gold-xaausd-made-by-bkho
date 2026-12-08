// Whole-history replay of the live engine's rules (lib/signal/live/engine.ts) for the offline evaluation in PROTOCOL.md.
// Pure: candles in, a list of simulated trades out. It reuses the engine's own detectors, pricing and bias helpers, so a rule
// cannot drift from production; tests/live-replay.test.mts checks that it agrees with `evaluateChart`.
// Offline simulation on demo-feed history: not verified trading performance.
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import type { Candle } from "../../lib/types.ts";
import { dmi, mirror } from "../../lib/signal/setups/ta.ts";
import { biasAtIndex, cooldownBars, DETECTORS, minLow, price, series, type Priced, type Raw, type Side } from "../../lib/signal/live/engine.ts";
import { BIAS_TIMEFRAME, LIVE_RULES as R } from "../../lib/signal/live/rules.ts";
import type { LiveSetupType } from "../../lib/signal/live/types.ts";

export interface Config {
  id: string;
  /** Share of the average day range added to the stop buffer (0 = the old engine; 0.2 = Donnelly ch. 12). */
  dayBuffer: 0 | 0.2;
  /** 4-hour cooling-off after a stopped-out setup (same side, same chart). */
  cooldown: boolean;
  /** Allowed detectors (null: all three). */
  detectors: LiveSetupType[] | null;
  /** Higher-chart ADX minimum (20 = the engine; 25 = Lien's "strong trend"). */
  minAdx: 20 | 25;
  /** Higher-chart swing structure must point WITH the trade (the engine only requires "not against"). */
  needStructure: boolean;
  /** Post-hoc diagnostic (Amendment 1): trade like a plain MT5 SL/TP bracket order, ignoring the engine's "close beyond the structure" exit. */
  bracketOnly?: boolean;
  /** Post-hoc diagnostic (Amendment 1): random entries instead of the detectors (a null benchmark with the same gates and pricing). */
  random?: { seed: number; prob: number };
}

export type ExitKind = "stop" | "target" | "invalidation";

export interface Trade {
  tf: ChartTimeframe;
  side: Side;
  type: LiveSetupType;
  /** UTC epoch seconds of the trigger bar's close. */
  time: number;
  /** UTC epoch seconds of the exit bar's open. */
  exitTime: number;
  exit: ExitKind;
  /** Result in R: (exit - fill) / (fill - stop), the spread already in the fill. */
  r: number;
  /** Planned reward-to-risk of the priced levels. */
  plannedRr: number;
  /** Risk in dollars (fill - stop). */
  risk: number;
  /** The priced levels in the chart's own price space (a short's are the real prices). */
  fill: number;
  stop: number;
  target: number;
}

export interface ReplayInput {
  tf: ChartTimeframe;
  bars: Candle[];
  htfBars: Candle[];
  /** 1D bars (the day range). For tf "1D" pass the chart's own bars. */
  dayBars: Candle[];
  spread: number;
  /** Only bars that closed at or before this epoch are used (the sealed-reserve cut). */
  endEpoch: number;
}

/** Index of the last bar of `b` closed by `closeSec`, scanning forward from `from` (bars and times only increase). */
function advance(b: Candle[], period: number, closeSec: number, from: number): number {
  let j = from;
  while (j + 1 < b.length && b[j + 1].time + period <= closeSec) j++;
  return b[j] && b[j].time + period <= closeSec ? j : -1;
}

export function replay(cfg: Config, inp: ReplayInput): Trade[] {
  const { tf, spread, endEpoch } = inp;
  const period = TIMEFRAME_SECONDS[tf];
  const htf = BIAS_TIMEFRAME[tf];
  const hPeriod = TIMEFRAME_SECONDS[htf];
  const dPeriod = TIMEFRAME_SECONDS["1D"];
  const bars = inp.bars.filter((c) => c.time + period <= endEpoch);
  const htfBars = inp.htfBars.filter((c) => c.time + hPeriod <= endEpoch);
  const dayBars = inp.dayBars.filter((c) => c.time + dPeriod <= endEpoch);
  const ltf = { long: series(bars), short: series(mirror(bars)) };
  const hs = { long: series(htfBars), short: series(mirror(htfBars)) };
  const atr = ltf.long.atr;
  const dayAtrSeries = dmi(dayBars).atr;
  const cool = cooldownBars(tf);
  const rand = cfg.random ? rng(cfg.random.seed) : null;
  const trades: Trade[] = [];
  const coolUntil: Record<Side, number> = { long: -1, short: -1 };
  let jh = 0;
  let jd = 0;
  for (let i = R.minBars; i < bars.length; i++) {
    const closeSec = bars[i].time + period;
    jh = Math.max(0, advance(htfBars, hPeriod, closeSec, jh));
    jd = Math.max(0, advance(dayBars, dPeriod, closeSec, jd));
    if (spread > R.maxSpreadAtr * atr[i]) continue;
    if (jd < R.minDayBars || !(dayAtrSeries[jd] > 0)) continue;
    const dayAtr = cfg.dayBuffer === 0 ? 0 : dayAtrSeries[jd];
    let hit: { side: Side; type: LiveSetupType; p: Priced; anchor: number } | null = null;
    for (const side of ["long", "short"] as Side[]) {
      if (cfg.cooldown && i <= coolUntil[side]) continue;
      const b = biasAtIndex(hs[side], jh);
      if (!b.up || !(b.adx !== null && b.adx >= cfg.minAdx) || (cfg.needStructure && b.structure !== "up")) continue;
      const candidates: (Raw | null)[] = rand
        ? [rand() < cfg.random!.prob ? ({ type: "trend-pullback", anchor: minLow(ltf[side].b, i - 9, i), objective: null, levels: [], why: "random entry" } as Raw) : null]
        : DETECTORS.map((detect) => detect(ltf[side], i));
      for (const raw of candidates) {
        if (!raw || (cfg.detectors && !cfg.detectors.includes(raw.type))) continue;
        const priced = price(raw, ltf[side].b[i].close, atr[i], spread, dayAtr);
        if ("no" in priced) continue;
        hit = { side, type: raw.type, p: priced.ok, anchor: raw.anchor };
        break;
      }
      if (hit) break;
    }
    if (!hit) continue;

    const { side, p, anchor } = hit;
    const s = ltf[side];
    const risk = p.fill - p.stop;
    let ended = -1;
    for (let k = i + 1; k < bars.length; k++) {
      const c = s.b[k];
      const stopped = c.low <= p.stop || (!cfg.bracketOnly && c.close < anchor);
      if (!stopped && c.high < p.target) continue;
      let exit: ExitKind;
      let px: number;
      if (c.low <= p.stop) {
        exit = "stop";
        px = Math.min(p.stop, c.open); // a gap through the stop fills at the open
      } else if (!cfg.bracketOnly && c.close < anchor) {
        exit = "invalidation";
        px = c.close;
      } else {
        exit = "target";
        px = p.target;
      }
      trades.push({ tf, side, type: hit.type, time: closeSec, exitTime: bars[k].time, exit, r: (px - p.fill) / risk, plannedRr: p.rr, risk, fill: side === "long" ? p.fill : -p.fill, stop: side === "long" ? p.stop : -p.stop, target: side === "long" ? p.target : -p.target });
      if (cfg.cooldown && exit !== "target") coolUntil[side] = k + cool;
      ended = k;
      break;
    }
    if (ended < 0) break; // unresolved at the end of the data: censored (and nothing later can start)
    i = ended; // the engine resumes after the exit bar
  }
  return trades;
}

export interface Summary {
  n: number;
  meanR: number | null;
  totalR: number;
  winRate: number | null;
  stopShare: number | null;
  targetShare: number | null;
  invalidationShare: number | null;
  profitFactor: number | null;
  maxDrawdownR: number;
  /** One-sided 95% lower bound of the mean R from a month-clustered bootstrap (null when n < 2). */
  lower95: number | null;
}

/** mulberry32: a small seeded generator, so a re-run gives identical bootstrap numbers. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const monthKey = (sec: number) => {
  const d = new Date(sec * 1000);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};

export function summarize(trades: Trade[], resamples = 10000, seed = 20261208): Summary {
  const n = trades.length;
  if (n === 0) return { n: 0, meanR: null, totalR: 0, winRate: null, stopShare: null, targetShare: null, invalidationShare: null, profitFactor: null, maxDrawdownR: 0, lower95: null };
  const sorted = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  let eq = 0;
  let peak = 0;
  let dd = 0;
  let gain = 0;
  let loss = 0;
  for (const t of sorted) {
    eq += t.r;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, peak - eq);
    if (t.r > 0) gain += t.r;
    else loss -= t.r;
  }
  const total = trades.reduce((a, t) => a + t.r, 0);
  const share = (k: ExitKind) => trades.filter((t) => t.exit === k).length / n;
  // Month-clustered bootstrap of the mean R: resample whole months, so trades that overlap in time stay together.
  const byMonth = new Map<number, { s: number; c: number }>();
  for (const t of trades) {
    const m = byMonth.get(monthKey(t.time)) ?? { s: 0, c: 0 };
    m.s += t.r;
    m.c += 1;
    byMonth.set(monthKey(t.time), m);
  }
  const months = [...byMonth.values()];
  let lower: number | null = null;
  if (resamples > 0 && n >= 2 && months.length >= 2) {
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
    lower = means[Math.floor(0.05 * resamples)];
  }
  return {
    n,
    meanR: total / n,
    totalR: total,
    winRate: trades.filter((t) => t.r > 0).length / n,
    stopShare: share("stop"),
    targetShare: share("target"),
    invalidationShare: share("invalidation"),
    profitFactor: loss > 0 ? gain / loss : null,
    maxDrawdownR: dd,
    lower95: lower,
  };
}
