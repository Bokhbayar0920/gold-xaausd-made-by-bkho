/**
 * Per-mode market structure: turns the raw candles into what the technical
 * and risk agents read for one trading mode (lib/signal/modes.ts).
 *
 *   Scalp      entry M5 (order blocks, sweeps, swings), M15 swings,
 *              unit = 15-minute ATR
 *   Day trade  entry M30, H1 swings, today's / yesterday's high and low,
 *              the last Asian, London and New York session high and low,
 *              unit = daily ATR
 *   Swing      entry H4 (built from 60 days of H1), D1 swings, the 50- and
 *              200-day EMAs, unit = daily ATR
 *
 * If a mode's own candles are missing (a Yahoo hiccup), it steps up to the
 * next timeframe that has data and says so (`degraded`), instead of failing.
 */
import { aggregateCandles } from "../candles";
import type { Candle, Session, Timeframe } from "../types";
import type { Level } from "./agents/risk";
import { BAR_SECONDS, type EmaLevel, type RangeLevel, type SwingSet } from "./agents/technical";
import { atr, closeChangeStdev, ema, last, swings } from "./indicators";
import { MODE_PROFILES, type ModeProfile, type TradingMode } from "./modes";

export interface ModeData {
  nowSec: number;
  /** All spot-shifted. `hourly` is 7 days; the others are optional. */
  hourly: Candle[];
  daily: Candle[];
  m5?: Candle[];
  m15?: Candle[];
  m30?: Candle[];
  /** About 60 days of H1, for swing mode's H4. */
  hourlyLong?: Candle[];
  /** Daily ATR, already computed by the engine. */
  atrD: number;
}

export interface ModeStructure {
  profile: ModeProfile;
  entryTf: Timeframe;
  entryBars: Candle[];
  entryAtr: number;
  /** The volatility unit, in dollars. */
  unit: number;
  refClose: number;
  swings: SwingSet[];
  ranges: RangeLevel[];
  emas: EmaLevel[];
  /** Every level, both sides of price, with English labels: targets and the no-stop level come from these. */
  levels: Level[];
  /** Close-to-close standard deviation of the entry timeframe, for the hold-time estimate. */
  sigma: number;
  /** The mode's own timeframe had no data, so a coarser one stands in. */
  degraded: boolean;
}

const finite = (x: number | undefined): x is number => typeof x === "number" && Number.isFinite(x);
const day = (unix: number) =>
  new Date(unix * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Bars whose period has ended by `nowSec`. */
const closed = (bars: Candle[] | undefined, tf: Timeframe, nowSec: number) =>
  (bars ?? []).filter((c) => c.time + BAR_SECONDS[tf] <= nowSec);

/** UTC session hours, [start, end). Gold's three liquidity waves. */
export const SESSIONS: Record<Session, [number, number]> = { asia: [0, 7], london: [7, 13], "new-york": [13, 21] };
const SESSION_NAME: Record<Session, string> = { asia: "Asian", london: "London", "new-york": "New York" };

/** The most recent completed run of each session (from H1 candles), within the last 3 days. */
export function sessionRanges(hourly: Candle[], nowSec: number, weight: number): RangeLevel[] {
  const out: RangeLevel[] = [];
  const today = Math.floor(nowSec / 86_400) * 86_400;
  for (const session of Object.keys(SESSIONS) as Session[]) {
    const [from, to] = SESSIONS[session];
    for (let back = 0; back <= 3; back++) {
      const start = today - back * 86_400 + from * 3600;
      const end = today - back * 86_400 + to * 3600;
      if (end > nowSec) continue;
      const bars = hourly.filter((c) => c.time >= start && c.time < end);
      if (bars.length < 3) continue;
      out.push({ kind: "session-level", session, time: start, weight, high: Math.max(...bars.map((b) => b.high)), low: Math.min(...bars.map((b) => b.low)) });
      break;
    }
  }
  return out;
}

/** Today's range so far (once it has 4 hours) and yesterday's full range, by UTC day. */
export function dayRanges(hourly: Candle[], nowSec: number, weight: number): RangeLevel[] {
  const today = Math.floor(nowSec / 86_400) * 86_400;
  const out: RangeLevel[] = [];
  const range = (from: number, to: number) => hourly.filter((c) => c.time >= from && c.time < to);
  const t = range(today, today + 86_400);
  if (t.length >= 4) out.push({ kind: "day-level", day: "today", time: today, weight, high: Math.max(...t.map((b) => b.high)), low: Math.min(...t.map((b) => b.low)) });
  // Yesterday, or the last day with data (Monday looks back to Friday).
  for (let back = 1; back <= 4; back++) {
    const y = range(today - back * 86_400, today - (back - 1) * 86_400);
    if (y.length >= 6) {
      out.push({ kind: "day-level", day: "previous", time: today - back * 86_400, weight, high: Math.max(...y.map((b) => b.high)), low: Math.min(...y.map((b) => b.low)) });
      break;
    }
  }
  return out;
}

/** Levels for targets, from swings, ranges and EMAs, with English labels. */
function asLevels(sets: SwingSet[], ranges: RangeLevel[], emas: EmaLevel[], extra: Level[]): Level[] {
  const out: Level[] = [];
  for (const s of sets) {
    for (const p of s.highs) out.push({ price: p.price, label: `${day(p.time)} ${s.tf} swing high` });
    for (const p of s.lows) out.push({ price: p.price, label: `${day(p.time)} ${s.tf} swing low` });
  }
  for (const r of ranges) {
    const name = r.kind === "day-level" ? (r.day === "previous" ? "yesterday's" : "today's") : `${SESSION_NAME[r.session ?? "asia"]} session`;
    out.push({ price: r.high, label: `${name} high` }, { price: r.low, label: `${name} low` });
  }
  for (const e of emas) if (finite(e.value)) out.push({ price: e.value, label: `${e.period}-period ${e.tf} EMA` });
  return [...out, ...extra];
}

export function buildModeStructure(mode: TradingMode, data: ModeData): ModeStructure {
  const profile = MODE_PROFILES[mode];
  const { nowSec, atrD } = data;
  const h1 = closed(data.hourly, "H1", nowSec);
  const h1Bars = h1.length > 0 ? h1 : data.hourly;
  const week: Level[] = [
    { price: Math.max(...data.hourly.map((c) => c.high)), label: "7-day high" },
    { price: Math.min(...data.hourly.map((c) => c.low)), label: "7-day low" },
  ];
  const atrH1 = last(atr(h1Bars, 14));

  /** Entry bars: the mode's timeframe if it has enough data, else the next one up. */
  const pick = (chain: [Timeframe, Candle[]][]) => {
    for (const [tf, bars] of chain) if (bars.length >= 30) return { tf, bars };
    return { tf: "H1" as Timeframe, bars: h1Bars };
  };

  if (mode === "scalp") {
    const m5 = closed(data.m5, "M5", nowSec);
    const m15 = closed(data.m15, "M15", nowSec);
    const entry = pick([["M5", m5], ["M15", m15]]);
    const entryAtr = last(atr(entry.bars, 14));
    const atrM15 = last(atr(m15, 14));
    const unit = finite(atrM15)
      ? atrM15
      : finite(entryAtr)
        ? entryAtr * Math.sqrt(BAR_SECONDS.M15 / BAR_SECONDS[entry.tf])
        : finite(atrH1) ? atrH1 / 2 : atrD / Math.sqrt(92);
    const sets: SwingSet[] = [{ tf: entry.tf, weight: 1, ...swings(entry.bars.slice(-288), 3) }];
    if (entry.tf === "M5" && m15.length >= 30) sets.push({ tf: "M15", weight: 1.5, ...swings(m15.slice(-192), 2) });
    const emas: EmaLevel[] = [{ tf: entry.tf, period: 50, value: last(ema(entry.bars.map((c) => c.close), 50)) ?? NaN, weight: 0.5 }];
    const ranges = dayRanges(h1Bars, nowSec, 1);
    const h1Swings: SwingSet = { tf: "H1", weight: 0, ...swings(h1Bars.slice(-48), 3) };
    return {
      profile,
      entryTf: entry.tf,
      entryBars: entry.bars,
      entryAtr: finite(entryAtr) ? entryAtr : unit / 2,
      unit,
      refClose: entry.bars[entry.bars.length - 1].close,
      swings: sets,
      ranges,
      emas,
      levels: asLevels([...sets, h1Swings], ranges, emas, week),
      sigma: closeChangeStdev(entry.bars.slice(-200)),
      degraded: entry.tf !== "M5",
    };
  }

  if (mode === "day") {
    const m30 = closed(data.m30, "M30", nowSec);
    const entry = pick([["M30", m30]]);
    const entryAtr = last(atr(entry.bars, 14));
    const sets: SwingSet[] = [{ tf: "H1", weight: 1, ...swings(h1Bars, 3) }];
    if (entry.tf === "M30") sets.push({ tf: "M30", weight: 0.75, ...swings(entry.bars.slice(-96), 3) });
    const ranges = [...dayRanges(h1Bars, nowSec, 1.75), ...sessionRanges(h1Bars, nowSec, 1.25)];
    const emas: EmaLevel[] = [{ tf: "H1", period: 50, value: last(ema(h1Bars.map((c) => c.close), 50)) ?? NaN, weight: 0.5 }];
    return {
      profile,
      entryTf: entry.tf,
      entryBars: entry.bars,
      entryAtr: finite(entryAtr) ? entryAtr : atrD / Math.sqrt(46),
      unit: atrD,
      refClose: entry.bars[entry.bars.length - 1].close,
      swings: sets,
      ranges,
      emas,
      levels: asLevels(sets, ranges, emas, week),
      sigma: closeChangeStdev(entry.bars.slice(-200)),
      degraded: entry.tf !== "M30",
    };
  }

  // Swing: H4 from the long hourly history (else the 7 days we always have).
  const longH1 = closed(data.hourlyLong && data.hourlyLong.length > h1Bars.length ? data.hourlyLong : h1Bars, "H1", nowSec);
  const h4 = aggregateCandles(longH1, 4).filter((c) => c.time + BAR_SECONDS.H4 <= nowSec);
  const entry = pick([["H4", h4]]);
  const entryAtr = last(atr(entry.bars, 14));
  const d1 = closed(data.daily, "D1", nowSec);
  const d1Closes = d1.map((c) => c.close);
  const sets: SwingSet[] = [{ tf: "D1", weight: 2, ...swings(d1.slice(-250), 3) }];
  if (entry.tf === "H4") sets.push({ tf: "H4", weight: 1.25, ...swings(entry.bars, 3) });
  const emas: EmaLevel[] = [
    { tf: "D1", period: 50, value: last(ema(d1Closes, 50)) ?? NaN, weight: 1 },
    { tf: "D1", period: 200, value: last(ema(d1Closes, 200)) ?? NaN, weight: 1.5 },
  ];
  const twentyDay = d1.slice(-20);
  const extra: Level[] = twentyDay.length >= 10
    ? [
        { price: Math.max(...twentyDay.map((c) => c.high)), label: "20-day high" },
        { price: Math.min(...twentyDay.map((c) => c.low)), label: "20-day low" },
      ]
    : [];
  return {
    profile,
    entryTf: entry.tf,
    entryBars: entry.bars,
    entryAtr: finite(entryAtr) ? entryAtr : atrD / 2,
    unit: atrD,
    refClose: entry.bars[entry.bars.length - 1].close,
    swings: sets,
    ranges: [],
    emas,
    levels: asLevels(sets, [], emas, [...week, ...extra]),
    sigma: closeChangeStdev(entry.bars.slice(-200)),
    degraded: entry.tf !== "H4",
  };
}
