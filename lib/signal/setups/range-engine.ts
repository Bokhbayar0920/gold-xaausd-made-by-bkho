/**
 * Active / Range-bound engine (Mode B). A companion to the Strict Trend engine
 * (engine.ts), which it doesn't change: it reuses that engine's timeframes,
 * spread and indicators, and answers in the same SetupState shape, so the rest
 * of the app works with either.
 *
 * Where Strict Trend waits for a trend (trading chart ADX above 22, direction
 * chart ADX above 25 and rising), this one trades the opposite regime: a
 * sideways market, buying a tested support and selling a tested resistance.
 *   Murphy ch. 4      support and resistance: levels where price turned before;
 *                     the more often tested, the more significant
 *   Lien ch. 8        range trading: buy low, sell high while the trend is weak;
 *                     ADX(14) below 20 marks a range rather than a trend
 *
 * For each trading chart of the mode, on every closed bar (longs on the bars,
 * shorts on their mirror image, exactly like engine.ts):
 *   1. Range: in the 60 bars before, at least two swing lows clustered in the
 *      lower third (support) and two swing highs in the upper third
 *      (resistance), at least 2.5 ATR apart, with at most 3 closes outside.
 *   2. Gates: the chart's ADX(14) below 20; the higher (direction) chart not in
 *      a confirmed trend against the trade (the ADX "rising" test of engine.ts,
 *      but with the shared 20 line and without its 20 EMA side check).
 *      NOT applied here, unlike engine.ts: the news-window and Asian-session
 *      blocks (triggerTimeBlocked) and the 2 ATR stretch limit. Phase 01 audit:
 *      docs/research/phase-01-report.md.
 *   3. Trigger (bar close only): the bar's low reaches the support (within
 *      0.3 ATR) and it closes back above the support, in the upper half of its
 *      own range (a rejection: a close near the bar's high after a
 *      test of the low as buyers taking over; the body's color doesn't matter),
 *      still in the lower half of the range.
 *   4. Levels: entry = close + spread; stop = below the bar's low and the
 *      support by spread + 0.25 ATR; target = just under the resistance
 *      (spread + 0.1 ATR). Reward at least twice the risk after spread.
 *   5. Confidence, 0-100: fixed points per checklist item (touches, how quiet
 *      ADX is, how high in its bar the close is, R:R, RSI, range width). At least 60. A
 *      checklist score, not a measured win rate.
 *   6. Tracking, selection and pending setups work as in engine.ts: active until
 *      the stop or target is touched; the highest timeframe wins (then the
 *      higher confidence); pending = closes of the forming bar that would
 *      trigger, assuming its low reaches the support.
 * Numbers without a book reference are my rules for turning the books' wording
 * into something a computer can check.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import { DIRECTION_TIMEFRAME, SETUP_RULES, TRADE_TIMEFRAMES, type SetupInput } from "./engine";
import { dmi, mirror, type Dmi } from "./ta";
import type { ActiveSetup, Confidence, PendingSetup, SetupGate, SetupSide, SetupState } from "./types";

export const RANGE_RULES = {
  /** The trading chart's ADX(14) must be below this. */
  maxAdx: 20,
  /** Bars before the trigger that define the range. */
  windowBars: 60,
  /** A swing low/high: the extreme of the 2 bars on each side. */
  pivotStrength: 2,
  /** Pivots within this many ATR form one level; a test of the level counts within it too. */
  levelTolAtr: 0.3,
  minTouches: 2,
  minWidthAtr: 2.5,
  /** Closes outside the range (beyond the tolerance) allowed in the window. */
  maxClosesOutside: 3,
  /** The close's place in its bar, 0 = low, 1 = high: at least this (the upper half). */
  minCloseLocation: 0.5,
  stopBufferAtr: 0.25,
  targetBufferAtr: 0.1,
  minConfidence: 60,
  minRewardToRisk: 2,
  /** Pending setups are only looked for when price is this close to the level. */
  pendingNearAtr: 1.5,
  maxPending: 6,
} as const;

const RANK: Record<ChartTimeframe, number> = { "1m": 0, "5m": 1, "15m": 2, "30m": 3, "1H": 4, "4H": 5, "1D": 6, "1W": 7 };
const round2 = (n: number) => Math.round(n * 100) / 100;
const ceil2 = (n: number) => Math.ceil(n * 100 - 1e-6) / 100;
const floor2 = (n: number) => Math.floor(n * 100 + 1e-6) / 100;

/** Wilder's RSI(14). On the mirror image it reads 100 − RSI, so a short's "oversold" is an overbought market. */
export function rsi(c: Candle[], n = 14): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  let up = 0;
  let down = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i].close - c[i - 1].close;
    const u = Math.max(d, 0);
    const v = Math.max(-d, 0);
    if (i <= n) {
      up += u / n;
      down += v / n;
    } else {
      up = (up * (n - 1) + u) / n;
      down = (down * (n - 1) + v) / n;
    }
    if (i >= n) out[i] = down === 0 ? 100 : 100 - 100 / (1 + up / down);
  }
  return out;
}

export interface Range {
  support: number;
  resistance: number;
  supportTouches: number;
  resistanceTouches: number;
}

/** Pivots clustered greedily from the lowest (or highest) up: each cluster's level is its mean. */
function clusters(values: number[], tol: number): { level: number; count: number }[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: { level: number; count: number; first: number; sum: number }[] = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last && v - last.first <= tol) {
      last.count++;
      last.sum += v;
      last.level = last.sum / last.count;
    } else out.push({ level: v, count: 1, first: v, sum: v });
  }
  return out;
}

/** The range in the window before bar i (side space: support is below, resistance above). */
export function findRange(b: Candle[], i: number, atr: number): Range | null {
  const { windowBars: w, pivotStrength: s, levelTolAtr, minTouches, minWidthAtr, maxClosesOutside } = RANGE_RULES;
  const from = i - w;
  const to = i - 1;
  if (from < 1 || !(atr > 0)) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let k = from; k <= to; k++) {
    hi = Math.max(hi, b[k].high);
    lo = Math.min(lo, b[k].low);
  }
  const lows: number[] = [];
  const highs: number[] = [];
  for (let k = from + s; k <= to - s; k++) {
    let isLow = true;
    let isHigh = true;
    // Strictly beyond the bars on the left, at least as far as those on the right: a flat
    // bottom (two equal lows) is one touch, not two.
    for (let j = k - s; j <= k + s; j++) {
      if (j === k) continue;
      if (j < k ? b[j].low <= b[k].low : b[j].low < b[k].low) isLow = false;
      if (j < k ? b[j].high >= b[k].high : b[j].high > b[k].high) isHigh = false;
    }
    if (isLow) lows.push(b[k].low);
    if (isHigh) highs.push(b[k].high);
  }
  const tol = levelTolAtr * atr;
  const third = (hi - lo) / 3;
  const pick = (cs: { level: number; count: number }[], ok: (l: number) => boolean, better: (a: number, b: number) => boolean) =>
    cs
      .filter((c) => c.count >= minTouches && ok(c.level))
      .sort((x, y) => y.count - x.count || (better(x.level, y.level) ? -1 : 1))[0];
  const sup = pick(clusters(lows, tol), (l) => l <= lo + third, (a, c) => a < c);
  const res = pick(clusters(highs, tol), (l) => l >= hi - third, (a, c) => a > c);
  if (!sup || !res || res.level - sup.level < minWidthAtr * atr) return null;
  let outside = 0;
  for (let k = from; k <= to; k++) if (b[k].close < sup.level - tol || b[k].close > res.level + tol) outside++;
  if (outside > maxClosesOutside) return null;
  return { support: sup.level, resistance: res.level, supportTouches: sup.count, resistanceTouches: res.count };
}

/** The higher chart's trend at a moment: ADX above 20 (the shared line, not engine.ts' 25) and rising, the leading DI gives the side; no 20 EMA check. */
function directionAt(dir: Candle[], d: Dmi, period: number, closeTime: number): { adx: number | null; rising: boolean; trend: "up" | "down" | "none" } {
  let j = -1;
  for (let k = dir.length - 1; k >= 0; k--) {
    if (dir[k].time + period <= closeTime) {
      j = k;
      break;
    }
  }
  const adx = j >= 0 ? d.adx[j] : NaN;
  const before = j - SETUP_RULES.adxRiseBars >= 0 ? d.adx[j - SETUP_RULES.adxRiseBars] : NaN;
  const ok = adx > SETUP_RULES.minAdx && adx > before;
  const trend = !ok ? "none" : d.plusDi[j] > d.minusDi[j] ? "up" : "down";
  return { adx: Number.isFinite(adx) ? adx : null, rising: adx > before, trend };
}

interface Trigger {
  fill: number;
  stop: number;
  target: number;
  rr: number;
  confidence: Confidence;
}

/** Steps 3-5 at bar i of a side-space series. `adx`, `atr`: the chart's (same on the mirror); `rsiSide`: this side's RSI. */
function trigger(b: Candle[], i: number, range: Range, atr: number, adx: number, rsiSide: number, spread: number): Trigger | null {
  const R = RANGE_RULES;
  if (!(adx < R.maxAdx)) return null;
  const bar = b[i];
  const tol = R.levelTolAtr * atr;
  const span = bar.high - bar.low;
  if (!(bar.low <= range.support + tol) || !(bar.close > range.support) || !(span > 0)) return null;
  const closeLocation = (bar.close - bar.low) / span;
  if (closeLocation < R.minCloseLocation) return null;
  if (!(bar.close < range.support + 0.5 * (range.resistance - range.support))) return null;

  const fill = bar.close + spread;
  const stop = Math.min(bar.low, range.support) - (spread + R.stopBufferAtr * atr);
  const target = range.resistance - (spread + R.targetBufferAtr * atr);
  const risk = fill - stop;
  if (!(risk > 0)) return null;
  // The spread must stay a small cost of the trade: at most 15% of the risk (same rule as engine.ts).
  if (spread > SETUP_RULES.maxSpreadRiskShare * risk) return null;
  const rr = (target - fill) / risk;
  if (!(rr >= R.minRewardToRisk)) return null;

  const widthAtr = (range.resistance - range.support) / atr;
  const parts: Confidence["parts"] = [
    { key: "touches", value: range.supportTouches, max: 25, points: range.supportTouches >= 4 ? 25 : range.supportTouches === 3 ? 18 : 10 },
    { key: "adx", value: adx, max: 20, points: adx < 15 ? 20 : 12 },
    { key: "rejection", value: closeLocation * 100, max: 20, points: closeLocation >= 0.75 ? 20 : 12 },
    { key: "room", value: rr, max: 15, points: rr >= 3 ? 15 : rr >= 2.5 ? 10 : 5 },
    { key: "rsi", value: rsiSide, max: 10, points: rsiSide < 35 ? 10 : rsiSide < 45 ? 5 : 0 },
    { key: "width", value: widthAtr, max: 10, points: widthAtr >= 4 ? 10 : widthAtr >= 3 ? 6 : 3 },
  ];
  const score = parts.reduce((sum, p) => sum + p.points, 0);
  if (score < R.minConfidence) return null;
  return { fill, stop, target, rr, confidence: { score, parts } };
}

interface Candidate {
  setup: ActiveSetup;
  outcome: "target" | "stop" | null;
}

const realLevels = (side: SetupSide, t: Trigger) => {
  const real = (v: number) => (side === "long" ? v : -v);
  return { entry: real(t.fill), stopLoss: real(t.stop), takeProfit: real(t.target), rewardToRisk: t.rr };
};

/** One trading chart: its range setups and gate. Exported for tests and replay tools. */
export function scanRangeTimeframe(tf: ChartTimeframe, bars: Candle[], dirTf: ChartTimeframe, dirBars: Candle[], nowSec: number, spread: number) {
  const period = TIMEFRAME_SECONDS[tf];
  const dirPeriod = TIMEFRAME_SECONDS[dirTf];
  const dirDmi = dmi(dirBars);
  const chart = dmi(bars); // ADX and ATR: the same on the mirror image
  let closed = bars.length - 1;
  while (closed > 0 && bars[closed - 1].time + period > nowSec) closed--;

  const now = directionAt(dirBars, dirDmi, dirPeriod, nowSec);
  const current = closed > 0 ? findRange(bars, closed, chart.atr[closed - 1]) : null;
  const unit = closed > 0 ? chart.atr[closed - 1] : NaN;
  const gate: SetupGate = {
    tf,
    directionTf: dirTf,
    adx: now.adx,
    adxRising: now.rising,
    trend: now.trend,
    tradeAdx: closed > 0 && Number.isFinite(chart.adx[closed - 1]) ? chart.adx[closed - 1] : null,
    data: true,
    range: current
      ? {
          support: current.support,
          resistance: current.resistance,
          supportTouches: current.supportTouches,
          resistanceTouches: current.resistanceTouches,
          widthAtr: (current.resistance - current.support) / unit,
        }
      : null,
  };

  const candidates: Candidate[] = [];
  const from = Math.max(RANGE_RULES.windowBars + 1, closed - SETUP_RULES.lookbackBars);
  for (const side of ["long", "short"] as SetupSide[]) {
    const b = side === "long" ? bars : mirror(bars);
    const r = rsi(b);
    let busyUntil = -1; // one range setup per side at a time
    for (let i = from; i < closed; i++) {
      if (i <= busyUntil) continue;
      const dir = directionAt(dirBars, dirDmi, dirPeriod, b[i].time + period);
      if (dir.trend === (side === "long" ? "down" : "up")) continue; // the higher chart trends against it
      const range = findRange(b, i, chart.atr[i]);
      if (!range) continue;
      const t = trigger(b, i, range, chart.atr[i], chart.adx[i], r[i], spread);
      if (!t) continue;
      let doneAt = Infinity;
      let outcome: Candidate["outcome"] = null;
      for (let k = i + 1; k < b.length; k++) {
        if (b[k].low <= t.stop) {
          doneAt = k;
          outcome = "stop";
          break;
        }
        if (b[k].high >= t.target) {
          doneAt = k;
          outcome = "target";
          break;
        }
      }
      busyUntil = doneAt;
      candidates.push({
        outcome,
        setup: {
          id: `${tf}:range-bounce:${side}:${bars[i].time}`,
          side,
          tf,
          directionTf: dirTf,
          pattern: "range-bounce",
          triggeredAt: new Date((b[i].time + period) * 1000).toISOString(),
          levels: realLevels(side, t),
          confidence: t.confidence,
        },
      });
    }
  }
  return { candidates, gate, closed };
}

/** Step 6: closes of the forming bar that would trigger, given that its low (high, for a short) reaches the level. */
export function rangePendingSetups(
  tf: ChartTimeframe,
  bars: Candle[],
  dirTf: ChartTimeframe,
  dirBars: Candle[],
  nowSec: number,
  spread: number,
  busy: Set<SetupSide>,
): PendingSetup[] {
  const period = TIMEFRAME_SECONDS[tf];
  let closed = bars.length;
  while (closed > 0 && bars[closed - 1].time + period > nowSec) closed--;
  if (closed <= RANGE_RULES.windowBars + 1) return [];
  const prefix = bars.slice(0, closed);
  const last = prefix[closed - 1];
  const forming = bars[closed] as Candle | undefined;
  const time = forming?.time ?? last.time + period;
  if (time + period <= nowSec) return [];
  const dir = directionAt(dirBars, dmi(dirBars), TIMEFRAME_SECONDS[dirTf], time + period);
  const unit = dmi(prefix).atr[closed - 1];
  if (!(unit > 0)) return [];

  const found: PendingSetup[] = [];
  for (const side of ["long", "short"] as SetupSide[]) {
    if (busy.has(side) || dir.trend === (side === "long" ? "down" : "up")) continue;
    const sidePrefix = side === "long" ? prefix : mirror(prefix);
    const sideForming = forming && (side === "long" ? forming : mirror([forming])[0]);
    const range = findRange(sidePrefix, closed, unit); // reads only the bars before `closed`
    if (!range) continue;
    const market = sideForming?.close ?? sidePrefix[closed - 1].close;
    if (market - range.support > RANGE_RULES.pendingNearAtr * unit || market < range.support - RANGE_RULES.levelTolAtr * unit) continue;

    // The bar dips to the support (or has already gone lower) and closes at `price`.
    const touch = Math.min(sideForming?.low ?? Infinity, range.support);
    const evaluate = (price: number): Trigger | null => {
      const open = sideForming?.open ?? sidePrefix[closed - 1].close;
      const bar: Candle = { time, open, high: Math.max(open, price, sideForming?.high ?? -Infinity), low: Math.min(open, price, touch), close: price };
      const series = [...sidePrefix, bar];
      const d = dmi(series);
      const r = findRange(series, closed, d.atr[closed]);
      if (!r) return null;
      return trigger(series, closed, r, d.atr[closed], d.adx[closed], rsi(series)[closed], spread);
    };

    const step = 0.05 * unit;
    const lo = range.support;
    const hi = range.support + 0.5 * (range.resistance - range.support);
    const grid: number[] = [];
    for (let p = lo + step / 2; p < hi; p += step) grid.push(p);
    const fires = grid.map((p) => evaluate(p) !== null);
    const a = fires.indexOf(true);
    if (a < 0) continue;
    let z = a;
    while (z + 1 < grid.length && fires[z + 1]) z++;
    const edge = (yes: number, no: number) => {
      for (let k = 0; k < 10; k++) {
        const mid = (yes + no) / 2;
        if (evaluate(mid)) yes = mid;
        else no = mid;
      }
      return yes;
    };
    const low = a === 0 ? grid[0] : edge(grid[a], grid[a - 1]);
    const high = z === grid.length - 1 ? grid[z] : edge(grid[z], grid[z + 1]);
    const t = evaluate(low)!;
    const real = (v: number) => (side === "long" ? v : -v);
    found.push({
      id: `${tf}:range-bounce:${side}:${time}`,
      side,
      tf,
      directionTf: dirTf,
      pattern: "range-bounce",
      closesAt: new Date((time + period) * 1000).toISOString(),
      entryZone: { from: real(low), to: real(high), toOpen: false },
      levels: realLevels(side, t),
      touch: real(range.support + RANGE_RULES.levelTolAtr * unit),
      confidence: t.confidence,
    });
  }
  return found;
}

/** Same input and answer shape as engine.ts evaluateSetups. */
export function evaluateRangeSetups({ mode, bars, now, shift = 0, spread = SETUP_RULES.spread }: SetupInput): SetupState {
  const nowSec = Math.floor(now.getTime() / 1000);
  const gates: SetupGate[] = [];
  const all: Candidate[] = [];
  const pending: PendingSetup[] = [];
  const market: Partial<Record<ChartTimeframe, number>> = {};

  for (const tf of TRADE_TIMEFRAMES[mode]) {
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    const b = bars[tf];
    const d = bars[dirTf];
    if (!b?.length || !d?.length) {
      gates.push({ tf, directionTf: dirTf, adx: null, adxRising: false, trend: "none", tradeAdx: null, data: false, range: null });
      continue;
    }
    const { candidates, gate } = scanRangeTimeframe(tf, b, dirTf, d, nowSec, spread);
    gates.push(gate);
    all.push(...candidates);
    const busy = new Set(candidates.filter((c) => c.outcome === null).map((c) => c.setup.side));
    pending.push(...rangePendingSetups(tf, b, dirTf, d, nowSec, spread, busy));
    market[tf] = b[b.length - 1].close;
  }

  const shiftLevels = (l: ActiveSetup["levels"]): ActiveSetup["levels"] => ({
    entry: round2(l.entry + shift),
    stopLoss: round2(l.stopLoss + shift),
    takeProfit: round2(l.takeProfit + shift),
    rewardToRisk: Math.round(l.rewardToRisk * 100) / 100,
  });
  const active = all
    .filter((c) => c.outcome === null)
    .sort(
      (a, b) =>
        RANK[b.setup.tf] - RANK[a.setup.tf] ||
        (b.setup.confidence?.score ?? 0) - (a.setup.confidence?.score ?? 0) ||
        Date.parse(b.setup.triggeredAt) - Date.parse(a.setup.triggeredAt),
    );
  const closedList = all
    .filter((c) => c.outcome !== null)
    .sort((a, b) => Date.parse(b.setup.triggeredAt) - Date.parse(a.setup.triggeredAt))
    .slice(0, 30)
    .map((c) => ({ id: c.setup.id, outcome: c.outcome! }));
  const best = active[0];
  const nearness = (p: PendingSetup) => Math.abs(p.entryZone.from - (market[p.tf] ?? p.entryZone.from));

  return {
    strategy: "range",
    status: best ? "active" : "wait",
    setup: best ? { ...best.setup, levels: shiftLevels(best.setup.levels) } : null,
    pending: pending
      .sort((a, b) => RANK[b.tf] - RANK[a.tf] || nearness(a) - nearness(b))
      .slice(0, RANGE_RULES.maxPending)
      .map((p) => ({
        ...p,
        // Rounded inward, so every price shown inside the zone triggers.
        entryZone: {
          from: (p.side === "long" ? ceil2 : floor2)(p.entryZone.from + shift),
          to: (p.side === "long" ? floor2 : ceil2)(p.entryZone.to + shift),
          toOpen: false,
        },
        levels: shiftLevels(p.levels),
        touch: p.touch === undefined ? undefined : round2(p.touch + shift),
      })),
    closed: closedList,
    gates: gates.map((g) =>
      g.range
        ? { ...g, range: { ...g.range, support: round2(g.range.support! + shift), resistance: round2(g.range.resistance! + shift) } }
        : g,
    ),
    spread,
  };
}
