/**
 * On-demand scan ("Арилжаа шинжлэх / Scan Trade Setup"): one answer across all eight charts, from the
 * live engine's own rules (engine.ts, rules.ts, docs/STRATEGY_RULES.md). Pure and deterministic:
 * candles, the locked engine state, the spread and the time in; one of three states out.
 *
 *   ENTER_NOW       a locked closed-bar BUY / SELL from the engine (fixed levels, R:R >= 2) that price
 *                   has not left: at most 0.25R past the locked entry, stop and target untouched (a setup
 *                   that already ran is "late", not "enter now"). The highest Setup Score wins; ties go
 *                   to the higher chart.
 *   UPCOMING_SETUP  no trigger yet, but the higher chart's bias is valid (ADX >= 20, 20/50 EMA, swing
 *                   structure) and price sits in one of the three setup zones. The projected levels use
 *                   the engine's own pricing (R:R >= 2 required) assuming the trigger close lands exactly
 *                   on the trigger price; the real levels lock only on the trigger bar's close.
 *   NO_TRADE        nothing qualifies: sideways / choppy (bias ADX < 20 or EMAs mixed), spread too wide,
 *                   a news or quiet-session window, or no history. Says why and which levels to watch.
 *
 * Nothing here repaints: it reads closed bars only, and ENTER_NOW levels are the locked ones.
 * The Setup Score is a checklist score, not a probability of winning.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import { mirror } from "../setups/ta";
import {
  biasAt,
  coolingSides,
  dayRangeFn,
  lastClosed,
  ltfTrend,
  maxHigh,
  minLow,
  price,
  round2,
  series,
  timeBlocked,
  type Bias,
  type Raw,
  type Series,
  type Side,
  words,
} from "./engine";
import { BIAS_TIMEFRAME, LIVE_RULES as R } from "./rules";
import type { LiveSetup, LiveSetupState, LiveSetupType, MtfAlignment } from "./types";

export type ScanStatus = "ENTER_NOW" | "UPCOMING_SETUP" | "NO_TRADE";
export type NoTradeKind = "chop" | "spread" | "news" | "session" | "data" | "no-zone" | "late" | "cooldown";

/** The exact condition to enter: a candle close beyond a price (or a sweep and close back). */
export interface ScanTrigger {
  tf: ChartTimeframe;
  kind: "close-beyond" | "sweep-reclaim" | "triggered";
  /** "above" for a BUY, "below" for a SELL. */
  side: "above" | "below";
  price: number;
  /** UTC ISO of the next close of that chart (when the condition can first be met). */
  closeBy: string;
  /** English text; the dashboard renders its own Mongolian from the fields above. */
  text: string;
}

export interface ScanRow {
  tf: ChartTimeframe;
  state: ScanStatus;
  direction: "BUY" | "SELL" | null;
  setupType: LiveSetupType | null;
  setupScore: number;
  kind: NoTradeKind | null;
  reason: string;
}

export interface WatchLevel {
  tf: ChartTimeframe;
  edge: "high" | "low";
  bars: number;
  price: number;
}

export interface ScanResult {
  status: ScanStatus;
  scannedAt: string;
  spread: number;
  timeframe: ChartTimeframe | null;
  direction: "BUY" | "SELL" | null;
  setupType: LiveSetupType | null;
  /** Checklist score 0-100: NOT a win rate. */
  setupScore: number;
  /** ENTER_NOW: the engine's lock id. */
  setupId: string | null;
  triggeredAt: string | null;
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  rewardToRisk: number | null;
  invalidationLevel: number | null;
  /** UPCOMING_SETUP: the close that triggers it, and the zone the setup is forming in. */
  triggerPrice: number | null;
  entryZone: { low: number; high: number } | null;
  whenToEnter: ScanTrigger | null;
  mtfAlignment: MtfAlignment | null;
  reasoning: string[];
  noTradeKind: NoTradeKind | null;
  noTradeReason: string | null;
  /** Structural breakout levels being watched (always present when candles are). */
  watchLevels: WatchLevel[];
  /** One row per chart, 1m first. */
  perTimeframe: ScanRow[];
}

export interface ScanInput {
  bars: Partial<Record<ChartTimeframe, Candle[]>>;
  now: Date;
  spread: number;
  /** The locked engine state (lock.ts applied), so ENTER_NOW shows exactly the levels on the dashboard. */
  state: LiveSetupState;
  /** Current bid; default: the last candle's close of the setup's chart. */
  spot?: number | null;
}

const TFS: ChartTimeframe[] = ["1m", "5m", "15m", "30m", "1H", "4H", "1D", "1W"];
/** Ties on score go to the higher chart. */
const RANK = (tf: ChartTimeframe) => TFS.indexOf(tf);
/** Trigger farther than this (ATR) from the last close is not "approaching". */
const NEAR_ATR = 1.5;
/** A not-yet-swept level counts when the close is within this (ATR) above it. */
const SWEEP_NEAR_ATR = 1;
/** Assumed sweep depth for the projected stop before the sweep happens (the real one locks on trigger). */
const SWEEP_DEPTH_ATR = 0.5;

const iso = (sec: number) => new Date(sec * 1000).toISOString();
const f2 = (n: number) => n.toFixed(2);

/** The engine's checklist score (engine.ts), for a projected setup. */
function checklist(bias: Bias, ltfWith: boolean, rr: number, hourUtc: number): number {
  return Math.min(
    100,
    40 +
      (bias.adx !== null && bias.adx >= R.strongHtfAdx ? 20 : 10) +
      (bias.structure === "up" ? 15 : 0) +
      (ltfWith ? 10 : 0) +
      (rr >= 2.5 ? 5 : 0) +
      (hourUtc >= 12 && hourUtc < 16 ? 10 : 0),
  );
}

interface Zone {
  raw: Raw;
  trigger: number;
  kind: ScanTrigger["kind"];
  zone: [number, number];
  note?: string;
}

/** A 30-70% pullback that has tested the 20 EMA: the next bar triggers on a close above max(prior high, EMA20). */
function pullbackZone(s: Series, i: number): Zone | null {
  const { b, ema20, atr } = s;
  let h = i - 1;
  for (let k = i - 19; k <= i - 1; k++) if (k >= 0 && b[k].high >= b[h].high) h = k;
  if (h >= i || h < 20) return null;
  const top = b[h].high;
  const base = minLow(b, h - 20, h);
  const low = minLow(b, h + 1, i);
  const depth = (top - low) / (top - base);
  if (!(depth >= R.minRetrace && depth <= R.maxRetrace)) return null;
  let touched = false;
  for (let k = h + 1; k <= i; k++) if (b[k].low <= ema20[k] + R.emaTouchAtr * atr[k]) touched = true;
  if (!touched) return null;
  const trigger = Math.max(b[i].high, ema20[i]);
  return {
    raw: {
      type: "trend-pullback",
      anchor: low,
      objective: top,
      levels: [],
      why: `${Math.round(depth * 100)}% pullback from ${f2(Math.abs(top))} to ${f2(Math.abs(low))} has tested the 20 EMA`,
    },
    trigger,
    kind: "close-beyond",
    zone: [ema20[i] - R.emaTouchAtr * atr[i], ema20[i] + R.emaTouchAtr * atr[i]],
  };
}

/** The last 10 closed bars span <= 2.5 ATR: the next close beyond the box triggers. */
function compressionZone(s: Series, i: number): Zone | null {
  const { b, atr } = s;
  const from = i - R.boxBars + 1;
  const before = atr[from - 1];
  if (from < 1 || !(before > 0)) return null;
  const hi = maxHigh(b, from, i);
  const lo = minLow(b, from, i);
  if (!(hi - lo <= R.maxBoxAtr * before)) return null;
  return {
    raw: {
      type: "compression-breakout",
      anchor: lo,
      objective: hi + (hi - lo),
      levels: [],
      why: `${R.boxBars}-bar box ${f2(Math.abs(lo))}-${f2(Math.abs(hi))} spans ${((hi - lo) / before).toFixed(1)} ATR (limit ${R.maxBoxAtr})`,
    },
    trigger: hi,
    kind: "close-beyond",
    zone: [lo, hi],
  };
}

/** The 25-bar swing level: swept and not yet reclaimed, or price within 1 ATR of it. */
function sweepZone(s: Series, i: number): Zone | null {
  const { b, atr } = s;
  // For the next bar j = i + 1 the engine's level is the low of [j-25, j-4].
  const level = minLow(b, i + 1 - R.sweepLookback, i + 1 - R.sweepRecentBars - 1);
  if (!Number.isFinite(level)) return null;
  const rangeHigh = maxHigh(b, i + 1 - R.sweepLookback, i);
  const swept = minLow(b, i - R.sweepRecentBars + 2, i);
  if (swept < level) {
    // Already swept in the recent bars; a close back above would have triggered (or been rejected).
    for (let k = i - R.sweepRecentBars + 2; k <= i; k++) if (b[k].low < level && b[k].close > level) return null;
    if (level - swept > 1.5 * atr[i]) return null;
    return {
      raw: { type: "liquidity-sweep", anchor: swept, objective: rangeHigh, levels: [], why: `stops {under} ${f2(Math.abs(level))} were run to ${f2(Math.abs(swept))}; no close back {above} yet` },
      trigger: level,
      kind: "close-beyond",
      zone: [swept, level],
    };
  }
  if (!(b[i].close - level <= SWEEP_NEAR_ATR * atr[i])) return null;
  const anchor = level - SWEEP_DEPTH_ATR * atr[i];
  return {
    raw: { type: "liquidity-sweep", anchor, objective: rangeHigh, levels: [], why: `price is within ${SWEEP_NEAR_ATR} ATR of the 25-bar swing {low} ${f2(Math.abs(level))}` },
    trigger: level,
    kind: "sweep-reclaim",
    zone: [anchor, level],
    note: `projected stop assumes a ${SWEEP_DEPTH_ATR} ATR sweep; the real one locks on the trigger bar`,
  };
}


interface Upcoming {
  tf: ChartTimeframe;
  side: Side;
  zone: Zone;
  entry: number;
  stop: number;
  target: number;
  rr: number;
  score: number;
  bias: Bias;
  closeBy: number;
  mtf: MtfAlignment;
}

type ChartScan = { up: Upcoming } | { kind: NoTradeKind; reason: string };

function scanChart(tf: ChartTimeframe, bars: Candle[] | undefined, htfBars: Candle[] | undefined, dayBars: Candle[] | undefined, nowSec: number, spread: number): ChartScan {
  const htf = BIAS_TIMEFRAME[tf];
  const period = TIMEFRAME_SECONDS[tf];
  const hPeriod = TIMEFRAME_SECONDS[htf];
  if (!bars?.length || !htfBars?.length) return { kind: "data", reason: `${tf} or ${htf} candles unavailable` };
  const closed = lastClosed(bars, period, nowSec) + 1;
  if (closed < R.minBars || lastClosed(htfBars, hPeriod, nowSec) + 1 < R.minBars) {
    return { kind: "data", reason: `not enough closed ${tf}/${htf} history (need ${R.minBars} bars each)` };
  }
  const i = closed - 1;
  const closeBy = bars[i].time + 2 * period; // the next bar's close
  const dayAtr = dayRangeFn(tf === "1D" ? bars : dayBars)(closeBy);
  if (dayAtr === null) return { kind: "data", reason: `need ${R.minDayBars} closed 1D candles to size the stop buffer (20% of the average day range)` };
  const ltf = { long: series(bars), short: series(mirror(bars)) };
  const hs = { long: series(htfBars), short: series(mirror(htfBars)) };
  const atr = ltf.long.atr[i];

  const biases = { long: biasAt(hs.long, hPeriod, nowSec), short: biasAt(hs.short, hPeriod, nowSec) };
  if (!biases.long.up && !biases.short.up) {
    const adx = biases.long.adx;
    return {
      kind: "chop",
      reason: adx !== null && adx < R.minHtfAdx
        ? `${htf} ADX ${adx.toFixed(1)} < ${R.minHtfAdx}: sideways / choppy`
        : `${htf} 20/50 EMA and swing structure not aligned (ADX ${adx?.toFixed(1) ?? "n/a"}): no trend to trade`,
    };
  }
  const block = timeBlocked(tf, closeBy);
  if (block) return { kind: block.startsWith("high-impact") ? "news" : "session", reason: `${block} at the next ${tf} close` };
  if (spread > R.maxSpreadAtr * atr) return { kind: "spread", reason: `spread ${f2(spread)} above 0.5 ATR (${f2(atr)})` };

  // After a stopped-out setup the engine stays out of that side for 4 hours (Donnelly ch. 12); so does the scan.
  const cooling = coolingSides(tf, bars, htfBars, dayBars, nowSec, spread);
  let best: Upcoming | null = null;
  let lastNo = "";
  for (const side of ["long", "short"] as Side[]) {
    const bias = biases[side];
    if (!bias.up) continue;
    if (cooling[side]) {
      lastNo = `cooling off ${R.cooldownHours}h after a stopped-out ${side === "long" ? "BUY" : "SELL"}`;
      continue;
    }
    const s = ltf[side];
    for (const zone of [sweepZone(s, i), pullbackZone(s, i), compressionZone(s, i)]) {
      if (!zone) continue;
      if (zone.trigger - s.b[i].close > NEAR_ATR * atr) {
        lastNo = `${zone.raw.type} trigger more than ${NEAR_ATR} ATR away`;
        continue;
      }
      const p = price(zone.raw, zone.trigger, atr, spread, dayAtr);
      if ("no" in p) {
        lastNo = `${zone.raw.type} zone skipped: ${p.no}`;
        continue;
      }
      const ltfWith = ltfTrend(ltf, i) === (side === "long" ? "up" : "down");
      const score = checklist(bias, ltfWith, p.ok.rr, new Date(closeBy * 1000).getUTCHours());
      if (best && best.score >= score) continue;
      const htfTrend = side === "long" ? "up" : "down";
      best = {
        tf,
        side,
        zone,
        entry: p.ok.fill,
        stop: p.ok.stop,
        target: p.ok.target,
        rr: p.ok.rr,
        score,
        bias,
        closeBy,
        mtf: {
          htf,
          htfTrend,
          htfAdx: bias.adx === null ? null : Math.round(bias.adx * 10) / 10,
          htfStructure: bias.structure === "up" ? htfTrend : bias.structure === "down" ? (side === "long" ? "down" : "up") : "none",
          ltfTrend: ltfTrend(ltf, i),
          aligned: true,
        },
      };
    }
  }
  if (best) return { up: best };
  const dir = biases.long.up ? "up" : "down";
  if (lastNo.startsWith("cooling off")) return { kind: "cooldown", reason: `${htf} trend ${dir}, but ${lastNo} on ${tf}` };
  return { kind: "no-zone", reason: `${htf} trend ${dir}, but price is in no setup zone on ${tf}${lastNo ? ` (${lastNo})` : ""}` };
}

/** The 20-bar closed high and low of the 1H and 4H charts (or whatever charts are present). */
function watchLevels(bars: ScanInput["bars"], nowSec: number): WatchLevel[] {
  const out: WatchLevel[] = [];
  const pick = (["1H", "4H"] as ChartTimeframe[]).filter((tf) => bars[tf]?.length);
  const charts = pick.length ? pick : TFS.filter((tf) => bars[tf]?.length).slice(-2);
  for (const tf of charts) {
    const b = bars[tf]!;
    const j = lastClosed(b, TIMEFRAME_SECONDS[tf], nowSec);
    if (j < 0) continue;
    out.push({ tf, edge: "high", bars: 20, price: round2(maxHigh(b, j - 19, j)) });
    out.push({ tf, edge: "low", bars: 20, price: round2(minLow(b, j - 19, j)) });
  }
  return out;
}

const empty = (now: Date, spread: number): Omit<ScanResult, "status" | "perTimeframe" | "watchLevels"> => ({
  scannedAt: now.toISOString(),
  spread,
  timeframe: null,
  direction: null,
  setupType: null,
  setupScore: 0,
  setupId: null,
  triggeredAt: null,
  entry: null,
  stopLoss: null,
  takeProfit: null,
  rewardToRisk: null,
  invalidationLevel: null,
  triggerPrice: null,
  entryZone: null,
  whenToEnter: null,
  mtfAlignment: null,
  reasoning: [],
  noTradeKind: null,
  noTradeReason: null,
});

/** Past the locked entry by more than this share of the risk, a running setup is too late to join. */
const LATE_R = 0.25;

/**
 * A locked setup is ENTER_NOW while its fixed levels (R:R >= 2) still apply: the current fill is no more
 * than LATE_R of the risk past the locked entry, and stop and target are untouched.
 */
function enterableNow(s: LiveSetup, spot: number | null, spread: number): { ok: true; rrNow: number } | { ok: false; reason: string } {
  if (s.entry === null || s.stopLoss === null || s.takeProfit === null || s.rewardToRisk === null) return { ok: false, reason: "levels missing" };
  if (s.rewardToRisk < R.minRewardToRisk) return { ok: false, reason: "reward under 2x risk" };
  if (spot === null) return { ok: true, rrNow: s.rewardToRisk };
  const buy = s.direction === "BUY";
  const fill = buy ? spot + spread : spot;
  const risk = buy ? fill - s.stopLoss : s.stopLoss - fill;
  const reward = buy ? s.takeProfit - fill : fill - s.takeProfit;
  if (!(risk > 0) || !(reward > 0)) return { ok: false, reason: "price is beyond the locked stop or target" };
  const rrNow = Math.floor((reward / risk) * 100) / 100;
  const lockedRisk = Math.abs(s.entry - s.stopLoss);
  const past = buy ? fill - s.entry : s.entry - fill;
  return past <= LATE_R * lockedRisk
    ? { ok: true, rrNow }
    : { ok: false, reason: `locked setup running, but price is ${(past / lockedRisk).toFixed(2)}R past the entry (R:R from ${f2(fill)} only ${rrNow.toFixed(2)}): too late` };
}

export function scanSetups({ bars, now, spread, state, spot }: ScanInput): ScanResult {
  const nowSec = Math.floor(now.getTime() / 1000);
  const watch = watchLevels(bars, nowSec);
  const byTf = new Map(state.setups.map((s) => [s.tf, s]));
  const lastClose = (tf: ChartTimeframe) => bars[tf]?.at(-1)?.close ?? null;

  // 1. ENTER_NOW: the engine's locked setups, still enterable at the current price.
  const rows = new Map<ChartTimeframe, ScanRow>();
  const enter: { s: LiveSetup; rrNow: number }[] = [];
  const late = new Set<ChartTimeframe>();
  for (const tf of TFS) {
    const s = byTf.get(tf);
    if (!s || s.direction === "WAIT" || !s.id) continue;
    const e = enterableNow(s, spot ?? lastClose(tf), state.spread);
    if (e.ok) {
      enter.push({ s, rrNow: e.rrNow });
      rows.set(tf, { tf, state: "ENTER_NOW", direction: s.direction, setupType: s.setupType, setupScore: s.confidence, kind: null, reason: s.reasoning[1] ?? "" });
    } else {
      late.add(tf);
      rows.set(tf, { tf, state: "NO_TRADE", direction: s.direction, setupType: s.setupType, setupScore: s.confidence, kind: "late", reason: e.reason });
    }
  }

  // 2. Every chart without a locked setup: an upcoming zone, or why not.
  const upcoming: Upcoming[] = [];
  for (const tf of TFS) {
    if (rows.has(tf)) continue;
    const c = scanChart(tf, bars[tf], bars[BIAS_TIMEFRAME[tf]], bars["1D"], nowSec, spread);
    if ("up" in c) {
      upcoming.push(c.up);
      rows.set(tf, { tf, state: "UPCOMING_SETUP", direction: c.up.side === "long" ? "BUY" : "SELL", setupType: c.up.zone.raw.type, setupScore: c.up.score, kind: null, reason: words(c.up.zone.raw.why, c.up.side) });
    } else {
      rows.set(tf, { tf, state: "NO_TRADE", direction: null, setupType: null, setupScore: 0, kind: c.kind, reason: c.reason });
    }
  }
  const perTimeframe = TFS.map((tf) => rows.get(tf)!);
  const better = (a: { score: number; tf: ChartTimeframe }, b: { score: number; tf: ChartTimeframe }) => b.score - a.score || RANK(b.tf) - RANK(a.tf);

  if (enter.length) {
    const { s, rrNow } = enter.sort((a, b) => better({ score: a.s.confidence, tf: a.s.tf }, { score: b.s.confidence, tf: b.s.tf }))[0];
    const buy = s.direction === "BUY";
    const closeSec = Date.parse(s.triggeredAt!) / 1000;
    return {
      ...empty(now, state.spread),
      status: "ENTER_NOW",
      timeframe: s.tf,
      direction: s.direction as "BUY" | "SELL",
      setupType: s.setupType,
      setupScore: s.confidence,
      setupId: s.id,
      triggeredAt: s.triggeredAt,
      entry: s.entry,
      stopLoss: s.stopLoss,
      takeProfit: s.takeProfit,
      rewardToRisk: s.rewardToRisk,
      invalidationLevel: s.invalidationLevel,
      triggerPrice: s.entry,
      whenToEnter: {
        tf: s.tf,
        kind: "triggered",
        side: buy ? "above" : "below",
        price: s.entry!,
        closeBy: iso(closeSec),
        text: `Triggered on the ${s.tf} close at ${iso(closeSec).slice(11, 16)} UTC: enter near ${f2(s.entry!)} with the locked stop ${f2(s.stopLoss!)} and target ${f2(s.takeProfit!)}. Cancel on a ${s.tf} close ${buy ? "below" : "above"} ${f2(s.invalidationLevel!)}.`,
      },
      mtfAlignment: s.mtfAlignment,
      reasoning: [...s.reasoning, `R:R from the current price ${rrNow.toFixed(2)}`],
      watchLevels: watch,
      perTimeframe,
    };
  }

  if (upcoming.length) {
    const u = upcoming.sort((a, b) => better(a, b))[0];
    const long = u.side === "long";
    const real = (v: number) => round2(long ? v : -v);
    const trig = real(u.zone.trigger);
    const [z1, z2] = u.zone.zone.map(real);
    const side = long ? "above" : "below";
    const text =
      u.zone.kind === "sweep-reclaim"
        ? `Wait for price to trade ${long ? "below" : "above"} ${f2(trig)}, then a ${u.tf} candle to close back ${side} ${f2(trig)} (first chance: the ${iso(u.closeBy).slice(11, 16)} UTC close).`
        : `Enter only after a ${u.tf} candle closes ${side} ${f2(trig)}${u.zone.raw.type === "trend-pullback" ? ` as a ${long ? "bullish" : "bearish"} bar` : ""} (first chance: the ${iso(u.closeBy).slice(11, 16)} UTC close). No close ${side}, no trade.`;
    return {
      ...empty(now, spread),
      status: "UPCOMING_SETUP",
      timeframe: u.tf,
      direction: long ? "BUY" : "SELL",
      setupType: u.zone.raw.type,
      setupScore: u.score,
      entry: real(u.entry),
      stopLoss: real(u.stop),
      takeProfit: real(u.target),
      rewardToRisk: Math.floor(u.rr * 100) / 100,
      invalidationLevel: real(u.zone.raw.anchor),
      triggerPrice: trig,
      entryZone: { low: Math.min(z1, z2), high: Math.max(z1, z2) },
      whenToEnter: { tf: u.tf, kind: u.zone.kind, side, price: trig, closeBy: iso(u.closeBy), text },
      mtfAlignment: u.mtf,
      reasoning: [
        `${u.mtf.htf} trend ${u.mtf.htfTrend} (ADX ${u.mtf.htfAdx}, structure ${u.mtf.htfStructure})`,
        words(u.zone.raw.why, u.side),
        `projected: entry ${f2(real(u.entry))}, stop ${f2(real(u.stop))}, target ${f2(real(u.target))} (${(Math.floor(u.rr * 100) / 100).toFixed(2)}R); levels lock only on the trigger close`,
        ...(u.zone.note ? [u.zone.note] : []),
      ],
      watchLevels: watch,
      perTimeframe,
    };
  }

  // 3. NO_TRADE: the most common reason across the charts (a "late" setup is its own reason).
  const counts = new Map<NoTradeKind, ChartTimeframe[]>();
  // Charts with no candles only decide when no chart has any.
  const anyData = perTimeframe.some((r) => r.kind !== "data");
  for (const r of perTimeframe) if (r.kind && (r.kind !== "data" || !anyData)) counts.set(r.kind, [...(counts.get(r.kind) ?? []), r.tf]);
  const order: NoTradeKind[] = ["data", "news", "spread", "chop", "session", "late", "cooldown", "no-zone"];
  const [kind, tfs] = [...counts.entries()].sort((a, b) => b[1].length - a[1].length || order.indexOf(a[0]) - order.indexOf(b[0]))[0] ?? ["data", TFS];
  const lead = {
    chop: "Sideways / choppy: the higher charts are not trending (ADX < 20 or EMAs mixed), so no trade is made up",
    spread: "Spread too wide for the risk: liquidity is thin",
    news: "Inside a high-impact news window",
    session: "Quiet Asian session: short charts stay flat",
    data: "Live broker candles unavailable",
    "no-zone": "Trend present, but price is in no setup zone yet",
    late: "The locked setups already ran: entering now would leave R:R under 2",
    cooldown: "Cooling off for 4 hours after a stopped-out setup (no immediate re-entry)",
  }[kind];
  const brk = watch.filter((w) => w.tf === watch[0]?.tf);
  return {
    ...empty(now, spread),
    status: "NO_TRADE",
    noTradeKind: kind,
    noTradeReason: `${lead} (${tfs.join(", ")}).`,
    reasoning: [
      ...perTimeframe.map((r) => `${r.tf}: ${r.reason}`),
      ...(brk.length === 2 ? [`watching a ${brk[0].tf} close above ${f2(brk[0].price)} or below ${f2(brk[1].price)} for a new trend`] : []),
    ],
    watchLevels: watch,
    perTimeframe,
  };
}

/** Free / signed-out view: the state, chart, side, type, score and the no-trade reason; no price at all. */
export type ScanPreview = Pick<ScanResult, "status" | "scannedAt" | "timeframe" | "direction" | "setupType" | "setupScore" | "noTradeKind" | "noTradeReason"> & {
  perTimeframe: Pick<ScanRow, "tf" | "state" | "direction" | "setupType" | "setupScore" | "kind">[];
};

export function toScanPreview(r: ScanResult): ScanPreview {
  return {
    status: r.status,
    scannedAt: r.scannedAt,
    timeframe: r.timeframe,
    direction: r.direction,
    setupType: r.setupType,
    setupScore: r.setupScore,
    noTradeKind: r.noTradeKind,
    noTradeReason: r.noTradeReason,
    perTimeframe: r.perTimeframe.map(({ tf, state, direction, setupType, setupScore, kind }) => ({ tf, state, direction, setupType, setupScore, kind })),
  };
}
