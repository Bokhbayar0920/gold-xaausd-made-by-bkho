// Data loaders for the optimization and validation scripts (docs/optimization-protocol.md).
//   loadMt5Dev()       MT5 broker charts + 1-minute bars, cut at the holdout boundary (development data).
//   loadDukascopy()    Dukascopy XAUUSD charts built from UTC 1-minute bars (untouched validation data).
import { existsSync, readFileSync } from "node:fs";
import type { ChartTimeframe } from "../../lib/candles.ts";
import type { MinuteSeries } from "../../lib/signal/multi/exits.ts";
import type { Bars } from "../../lib/signal/multi/types.ts";
import type { Candle } from "../../lib/types.ts";

const ROOT = new URL("../../", import.meta.url);
const WEEK = 7 * 86400;
const SHIFT = 2.5 * 86400;
const DAY = 86400;

/** The MT5 broker's measured UTC offset (hours) for a server time (measure_mt5_offsets.py). */
function mt5OffsetFn() {
  const offsets = JSON.parse(readFileSync(new URL(".backtest-data/mt5/offsets.json", ROOT), "utf8")) as { weeks: Record<string, [number, string]> };
  const keys = Object.keys(offsets.weeks).map(Number).sort((a, b) => a - b);
  return (serverSec: number): number => {
    const k = Math.floor((serverSec - SHIFT) / WEEK);
    const hit = offsets.weeks[String(k)];
    if (hit) return hit[0];
    const near = keys.reduce((best, x) => (Math.abs(x - k) < Math.abs(best - k) ? x : best), keys[0]);
    return offsets.weeks[String(near)][0];
  };
}

function readCsv(path: URL): number[][] {
  const text = readFileSync(path, "utf8");
  const out: number[][] = [];
  let start = text.indexOf("\n") + 1;
  while (start < text.length) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = text.length;
    const line = text.slice(start, end).trim();
    if (line) out.push(line.split(",").map(Number));
    start = end + 1;
  }
  return out;
}

const toMinutes = (bars: Candle[]): MinuteSeries => ({
  time: bars.map((b) => b.time),
  open: bars.map((b) => b.open),
  high: bars.map((b) => b.high),
  low: bars.map((b) => b.low),
});

/** The holdout boundary of the MT5 history (mt5-backtest.mts: 60% of the 15m history after warm-up). */
export function mt5HoldoutFrom(bars15: Candle[], warmup = 300): number {
  return bars15[warmup].time + 0.6 * (bars15[bars15.length - 1].time - bars15[warmup].time);
}

/** The whole MT5 history (development + consumed holdout) and the holdout boundary. */
export function loadMt5Full(): { bars: Bars; minutes: MinuteSeries; cut: number; server: string } {
  return loadMt5(false);
}

export function loadMt5Dev(): { bars: Bars; minutes: MinuteSeries; cut: number; server: string } {
  return loadMt5(true);
}

function loadMt5(devOnly: boolean): { bars: Bars; minutes: MinuteSeries; cut: number; server: string } {
  const offset = mt5OffsetFn();
  const bars: Bars = {};
  let server = "";
  for (const [file, tf] of [
    ["M5", "5m"],
    ["M15", "15m"],
    ["M30", "30m"],
    ["H1", "1H"],
    ["H4", "4H"],
    ["D1", "1D"],
    ["W1", "1W"],
  ] as [string, ChartTimeframe][]) {
    const raw = JSON.parse(readFileSync(new URL(`.backtest-data/mt5/${file}.json`, ROOT), "utf8")) as { server: string; rows: number[][] };
    server = raw.server;
    const out: Candle[] = [];
    for (const [t, o, h, l, c] of raw.rows) {
      const time = t - offset(t) * 3600;
      if (out.length && time <= out[out.length - 1].time) continue;
      out.push({ time, open: o, high: h, low: l, close: c });
    }
    bars[tf] = out;
  }
  const cut = mt5HoldoutFrom(bars["15m"]!);
  if (devOnly) for (const tf of Object.keys(bars) as ChartTimeframe[]) bars[tf] = bars[tf]!.filter((c) => c.time < cut);
  const m1: Candle[] = [];
  for (const [t, o, h, l, c] of readCsv(new URL(".backtest-data/mt5/M1.csv", ROOT))) {
    const time = t - offset(t) * 3600;
    if (devOnly && time >= cut) break;
    if (m1.length && time <= m1[m1.length - 1].time) continue;
    m1.push({ time, open: o, high: h, low: l, close: c });
  }
  return { bars, minutes: toMinutes(m1), cut, server };
}

// ---------------------------------------------------------------------------------------------
// Validation 1-minute data (UTC): HistData (or Dukascopy) bid bars. Signal charts from 1-minute bars;
// 4H / 1D on the New York 17:00 close.

function nthSunday(year: number, month: number, n: number): number {
  const first = Date.UTC(year, month, 1) / 1000;
  const dow = new Date(first * 1000).getUTCDay();
  return first + ((7 - dow) % 7) * DAY + (n - 1) * 7 * DAY;
}
/** New York on summer time at this UTC moment (2nd Sunday of March 07:00 UTC → 1st Sunday of November 06:00 UTC). */
function nySummer(t: number): boolean {
  const y = new Date(t * 1000).getUTCFullYear();
  return t >= nthSunday(y, 2, 2) + 7 * 3600 && t < nthSunday(y, 10, 1) + 6 * 3600;
}
/** Start (UTC) of the New York trading day containing t: 17:00 New York = 21:00 / 22:00 UTC. */
function nyDayStart(t: number): number {
  const h = nySummer(t) ? 21 : 22;
  return Math.floor((t - h * 3600) / DAY) * DAY + h * 3600;
}

function aggregate(m1: Candle[], key: (t: number) => number): Candle[] {
  const out: Candle[] = [];
  for (const c of m1) {
    const t = key(c.time);
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
    } else out.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close });
  }
  return out;
}

export function loadDukascopy(): { bars: Bars; minutes: MinuteSeries; medianSpread: number; from: number; to: number } {
  // DUKA_CSV: another file in the same format (the smoke test of the scripts uses development data).
  // The validation data (docs/optimization-protocol.md amendment: HistData, converted to UTC by
  // fetch_histdata.py). DUKA_CSV: another file in the same format (the scripts' smoke test).
  const path = process.env.DUKA_CSV ? new URL(process.env.DUKA_CSV, ROOT) : new URL(".backtest-data/histdata/XAUUSD_M1.csv", ROOT);
  if (!existsSync(path)) throw new Error("Run python -I scripts/backtest/fetch_histdata.py first.");
  const m1: Candle[] = [];
  const spreads: number[] = [];
  for (const [t, o, h, l, c, sp] of readCsv(path)) {
    if (m1.length && t <= m1[m1.length - 1].time) continue;
    m1.push({ time: t, open: o, high: h, low: l, close: c });
    if (Number.isFinite(sp) && sp > 0) spreads.push(sp);
  }
  spreads.sort((a, b) => a - b);
  const grid = (p: number) => (t: number) => Math.floor(t / p) * p;
  const monday = (t: number) => {
    const d = Math.floor(t / DAY) * DAY;
    return d - (((Math.floor(d / DAY) + 3) % 7) * DAY);
  };
  const bars: Bars = {
    "5m": aggregate(m1, grid(300)),
    "15m": aggregate(m1, grid(900)),
    "30m": aggregate(m1, grid(1800)),
    "1H": aggregate(m1, grid(3600)),
    "4H": aggregate(m1, (t) => {
      const d = nyDayStart(t);
      return d + Math.floor((t - d) / 14400) * 14400;
    }),
    "1D": aggregate(m1, nyDayStart),
    "1W": aggregate(m1, monday),
  };
  return { bars, minutes: toMinutes(m1), medianSpread: spreads[Math.floor(spreads.length / 2)] ?? 0.3, from: m1[0]?.time ?? 0, to: m1[m1.length - 1]?.time ?? 0 };
}
