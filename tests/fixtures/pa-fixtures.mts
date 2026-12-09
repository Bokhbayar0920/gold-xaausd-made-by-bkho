// Synthetic bars for the R003 price-action detector: a complete BUY setup across all 8 timeframes
// (W1/D1/H4/H1 up, an M15 or M30 sweep of a swing low inside a key zone, strong BOS, M5 FVG, M1 retest).
// No market data. SELL cases flip every price (4000 - p) so both sides use the same story.
import { strict as assert } from "node:assert";
import type { Candle } from "../../lib/types.ts";
import type { PaBars } from "../../lib/signal/v2/pa/types.ts";

export const FLIP = 4000;
const W = 1; // wick added around every close-to-close step

// The wick goes on the far side of the move only, so a turning bar's extreme is strictly beyond its neighbours.
const bar = (time: number, o: number, c: number, wick = W): Candle =>
  c >= o ? { time, open: o, close: c, high: c + wick, low: o - 0.2 * wick } : { time, open: o, close: c, low: c - wick, high: o + 0.2 * wick };

/** Close-to-close path through `waypoints`, `per` bars per leg; the last bar CLOSES at `endTime`. */
export function zig(endTime: number, sec: number, waypoints: number[], per: number | number[], wick = W): Candle[] {
  const legs = waypoints.length - 1;
  const counts = Array.isArray(per) ? per : new Array<number>(legs).fill(per);
  const total = counts.reduce((a, b) => a + b, 0);
  const out: Candle[] = [];
  let t = endTime - total * sec;
  let prev = waypoints[0];
  for (let l = 0; l < legs; l++) {
    for (let k = 1; k <= counts[l]; k++) {
      const c = waypoints[l] + ((waypoints[l + 1] - waypoints[l]) * k) / counts[l];
      out.push(bar(t, prev, c, wick));
      prev = c;
      t += sec;
    }
  }
  return out;
}

export const flip = (bars: Candle[]): Candle[] => bars.map((c) => ({ time: c.time, open: FLIP - c.open, high: FLIP - c.low, low: FLIP - c.high, close: FLIP - c.close }));

export interface Scenario {
  bars: PaBars;
  now: number;
  bid: number;
  ask: number;
  /** Real (BUY-space) numbers of the planted setup. */
  meta: { S: number; sweepTf: "M15" | "M30"; sweepLow: number; bosClose: number; triggerClose: number };
}

export interface ScenarioOptions {
  sweepTf?: "M15" | "M30";
  /** The highest H1/H4/D1 swing high (the TP). Default 2040. */
  highTop?: number;
  spread?: number;
  /** Seconds after the retest bar closed. */
  age?: number;
  /** Make M30 a flat sideways box. */
  m30Sideways?: boolean;
  /** Put a close below an M30 swing low just before the sweep. */
  m30OppositeBos?: boolean;
  /** An M30 bar that is still open when the M15 sweep opens closes below the last swing low (must NOT block: it was not closed yet). */
  m30StraddleBelow?: boolean;
  /** Make H1 a downtrend (disagreement). */
  h1Down?: boolean;
  /** Skip the M1 retest (the trigger bar never touches the zone). */
  noRetest?: boolean;
  /** An M1 close below the sweep low after the BOS. */
  m1BreaksSweep?: boolean;
}

const BASE = 1_699_999_200; // divisible by 60, 300, 900, 1800

/** Split one bar into n sub-bars that walk open -> close; extremes are patched onto the first sub-bars that reach them. */
function split(b: Candle, n: number, sec: number): Candle[] {
  const out: Candle[] = [];
  for (let k = 0; k < n; k++) {
    const o = b.open + ((b.close - b.open) * k) / n;
    const c = b.open + ((b.close - b.open) * (k + 1)) / n;
    out.push({ time: b.time + k * sec, open: o, close: c, high: Math.max(o, c) + 0.05, low: Math.min(o, c) - 0.05 });
  }
  return out;
}

export function buyScenario(opt: ScenarioOptions = {}): Scenario {
  const tf = opt.sweepTf ?? "M15";
  const sec = tf === "M15" ? 900 : 1800;
  const highTop = opt.highTop ?? 2040;
  const spread = opt.spread ?? 0.3;
  const S = BASE; // open time of the sweep bar
  const nSub = sec / 300; // M5 bars per sweep-timeframe bar
  const bosOpen = S + 2 * sec;
  const bosClose = bosOpen + sec;
  const triggerOpen = bosClose + 25 * 60;
  const triggerClose = triggerOpen + 60;
  const now = triggerClose + (opt.age ?? 30);

  // --- sweep-timeframe bars: prefix, descent to the swing low P (~1981), rally to H (~1994), slide, sweep, drift, BOS, two more
  const desc = zig(S, sec, [2005, 1981, 1994, 1986], [8, 4, 3]);
  const pre = zig(S - 15 * sec, sec, [1930, 1995, 1955, 2005], 8);
  const sweep: Candle = { time: S, open: 1985, high: 1986, low: 1979, close: 1983 };
  const drift: Candle = { time: S + sec, open: 1983, high: 1984.5, low: 1982.5, close: 1983.5 };
  const bos: Candle = { time: bosOpen, open: 1983.5, high: 1999, low: 1983, close: 1998 };
  const post1: Candle = { time: bosClose, open: 1998, high: 1998.5, low: 1992, close: 1993 };
  const post2: Candle = { time: bosClose + sec, open: 1993, high: 1994, low: 1987, close: 1988 };
  const lead = [...pre, ...desc, sweep, drift, bos, post1, post2];
  const other = (otherSec: number): Candle[] => zig(now, otherSec, [1930, 1995, 1960, 2005, 1985, 2010], 8);
  const m15 = tf === "M15" ? lead : other(900);
  let m30 = tf === "M30" ? lead : other(1800);
  if (opt.m30Sideways) m30 = Array.from({ length: 40 }, (_, i) => bar(now - (40 - i) * 1800, 1990 + (i % 2 ? 0.4 : 0), 1990 + (i % 2 ? 0 : 0.4), 0.3));
  if (opt.m30OppositeBos && tf === "M15") {
    // an M30 bar that closed below the last swing low, shortly before the M15 sweep
    m30 = zig(now, 1800, [1930, 1995, 1955, 2005, 1985, 2010], 8);
    const idx = m30.findIndex((c) => c.time >= S - 1800);
    const swingLow = Math.min(...m30.slice(Math.max(0, idx - 10), idx).map((c) => c.low));
    m30[idx - 1] = { ...m30[idx - 1], open: swingLow + 2, close: swingLow - 3, high: swingLow + 2.5, low: swingLow - 3.5 };
  }

  if (opt.m30StraddleBelow && tf === "M15") {
    m30 = zig(now, 1800, [1930, 1995, 1960, 2005, 1985, 2010], 8);
    let idx = m30.length - 1;
    while (idx > 0 && m30[idx].time > S) idx--; // the M30 bar open at the sweep's open: its close lies after the sweep opened
    assert(m30[idx].time <= S && S < m30[idx].time + 1800);
    const swingLow = Math.min(...m30.slice(Math.max(0, idx - 10), idx).map((c) => c.low));
    m30[idx] = { ...m30[idx], open: swingLow + 2, close: swingLow - 3, high: swingLow + 2.5, low: swingLow - 3.5 };
  }

  // --- M5: sub-bars of every sweep-timeframe bar; the sweep bar, then FVG inside the BOS bar
  const m5: Candle[] = [];
  for (const b of lead) {
    if (b.time < S - 10 * sec) continue;
    if (b.time === S) {
      const lows = [
        { o: 1985, h: 1986, l: 1983.5, c: 1984 },
        { o: 1984, h: 1984.5, l: 1979, c: 1980 },
        { o: 1980, h: 1983.5, l: 1979.5, c: 1983 },
      ];
      for (let k = 0; k < nSub; k++) {
        const src = k < 3 ? lows[k] : { o: 1983, h: 1983.4, l: 1982.8, c: 1983 };
        m5.push({ time: S + k * 300, open: src.o, high: src.h, low: src.l, close: src.c });
      }
    } else if (b.time === bosOpen) {
      const first = [
        { o: 1983.5, h: 1985, l: 1983, c: 1984.5 }, // a
        { o: 1984.5, h: 1992, l: 1984.4, c: 1991.5 }, // b
        { o: 1991.5, h: 1999, l: 1986.5, c: 1998 }, // c: its low 1986.5 leaves a gap above a's high 1985
      ];
      for (let k = 0; k < nSub; k++) {
        const src = k < 3 ? first[k] : { o: 1998, h: 1998.5, l: 1997.5, c: 1998 };
        m5.push({ time: bosOpen + k * 300, open: src.o, high: src.h, low: src.l, close: src.c });
      }
    } else if (b.time === S + sec) {
      for (let k = 0; k < nSub; k++) m5.push({ time: b.time + k * 300, open: 1983, high: 1984, low: 1982.5, close: 1983.2 + (0.3 * k) / nSub });
    } else if (b.time >= bosClose) {
      continue;
    } else m5.push(...split(b, nSub, 300));
  }
  // after the BOS: M5 closes stay above the FVG's bottom (1985)
  const post5 = [1993, 1989.5, 1989, 1988.5, 1988, 1988, 1987.8, 1987.6, 1987.8, 1987.5, 1987.6, 1987.7, 1987.5, 1987.5, 1987.6, 1987.6, 1987.7, 1987.6];
  let prev5 = 1998;
  post5.forEach((c, k) => {
    const t = bosClose + k * 300;
    if (t + 300 <= now) m5.push({ time: t, open: prev5, close: c, high: Math.max(prev5, c) + 0.3, low: Math.min(prev5, c) - 0.3 });
    prev5 = c;
  });

  // --- M1: flat-ish before the BOS close, then a drift down to the zone top (1986.5) and the touch-and-reject bar
  const m1: Candle[] = [];
  for (const b of m5.filter((x) => x.time < bosClose)) m1.push(...split(b, 5, 60));
  let p = 1998;
  for (let k = 0; k < 25; k++) {
    const c = Math.max(1987.6, p - 0.45);
    m1.push({ time: bosClose + k * 60, open: p, close: c, high: p + 0.2, low: c - 0.2 });
    p = c;
  }
  if (opt.m1BreaksSweep) m1[m1.length - 3] = { ...m1[m1.length - 3], open: 1987, close: 1978.5, high: 1987.2, low: 1978.2 };
  const touch = opt.noRetest ? { open: 1987.5, high: 1987.9, low: 1987.2, close: 1987.7 } : { open: 1987.2, high: 1987.8, low: 1986.3, close: 1987.6 };
  m1.push({ time: triggerOpen, ...touch });

  // --- HTF: up-trending zigzags ending near 1996; the last confirmed swing low is 1980 (-wick), the last confirmed swing high is highTop
  const path = [1900, 1990, 1930, highTop, 1980, 1996];
  const h1 = opt.h1Down ? zig(now, 3600, [2100, 2000, 2060, 1950, 2020, 1900], 48) : zig(now, 3600, path, 48);
  const bars: PaBars = {
    M1: m1,
    M5: m5,
    M15: m15,
    M30: m30,
    H1: h1,
    H4: zig(now, 14400, path, 12),
    D1: zig(now, 86400, path, 10),
    W1: zig(now, 604800, path, 8),
  };
  return {
    bars,
    now,
    bid: cents(1987.55),
    ask: cents(1987.55 + spread),
    meta: { S, sweepTf: tf, sweepLow: 1979, bosClose, triggerClose },
  };
}

function cents(x: number) {
  return Math.round(x * 100) / 100;
}

/** The same story mirrored: a SELL. */
export function sellScenario(opt: ScenarioOptions = {}): Scenario {
  const s = buyScenario(opt);
  const bars = Object.fromEntries(Object.entries(s.bars).map(([k, v]) => [k, flip(v)])) as PaBars;
  // BUY used ask = bid + spread; for SELL the entry is the bid, so mirror the quote around the same mid
  const mirroredBid = cents(FLIP - s.ask);
  return { ...s, bars, bid: mirroredBid, ask: cents(mirroredBid + (s.ask - s.bid)) };
}
