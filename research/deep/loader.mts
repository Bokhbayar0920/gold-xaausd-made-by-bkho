// Deep Research Engine, layer L1: read-only bar loaders. Every loader returns ONLY development-period data: the file is read,
// converted (per bar, with research/src/time.mts) and passed through the cut gate before anything leaves this module.
// Reserve rows are counted (droppedAfterCut), never inspected. Columns read: time, OHLC, tick_volume, spread. The `real_volume`
// column (index 7 of the XAUUSD files) is never read: it exists only on D1 2012-2018 and its provenance is unverified.
import { readFileSync } from "node:fs";
import type { ChartTimeframe } from "../../lib/candles.ts";
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import type { Candle } from "../../lib/types.ts";
import { serverOffsetHours } from "../src/time.mts";
import { assertDevelopment, gateSeries, type DeepSeries } from "./gate.mts";

export const XAU_RAW = new URL("../data/raw/", import.meta.url);
export const CROSS_RAW = new URL("../../evaluation/cross-market/data/", import.meta.url);
export const FILE_TF: Record<string, ChartTimeframe> = { M1: "1m", M5: "5m", M15: "15m", M30: "30m", H1: "1H", H4: "4H", D1: "1D", W1: "1W" };

export interface RawFile {
  meta: { point: number; symbol?: string };
  rows: number[][];
}

/**
 * Converts raw rows WITHOUT the cut. Exported only so tests can build synthetic series; loaders always apply the gate.
 * Uses the same per-bar conversion as research/src/feed.mts (serverOffsetHours), not one current offset.
 */
export function rawToSeriesUngated(raw: RawFile, symbol: string, tf: ChartTimeframe): DeepSeries {
  const point = raw.meta.point;
  const candles: Candle[] = [];
  const spreadUsd: number[] = [];
  const offsetHours: number[] = [];
  const tickVolume: number[] = [];
  for (const [t, o, h, l, c, v, sp] of raw.rows) {
    const off = serverOffsetHours(t);
    candles.push({ time: t - off * 3600, open: o, high: h, low: l, close: c });
    spreadUsd.push(Math.round(sp * point * 1e8) / 1e8);
    offsetHours.push(off);
    tickVolume.push(v);
  }
  return { tf, symbol, point, candles, spreadUsd, offsetHours, tickVolume };
}

export interface LoadedDevelopment {
  series: DeepSeries;
  rowsInFile: number;
  droppedAfterCut: number;
  invalidBars: number;
}

/** Loads one file, applies the cut gate and asserts the result. */
export function loadDevelopment(url: URL, symbol: string, tf: ChartTimeframe, cutEpoch: number): LoadedDevelopment {
  const raw = JSON.parse(readFileSync(url, "utf8")) as RawFile;
  const period = TIMEFRAME_SECONDS[tf];
  const series = gateSeries(rawToSeriesUngated(raw, symbol, tf), cutEpoch, period);
  assertDevelopment(series, cutEpoch, period);
  const invalidBars = series.candles.filter((c) => !(c.high >= c.low) || !(c.high >= Math.max(c.open, c.close)) || !(c.low <= Math.min(c.open, c.close)) || ![c.open, c.high, c.low, c.close].every(Number.isFinite)).length;
  return { series, rowsInFile: raw.rows.length, droppedAfterCut: raw.rows.length - series.candles.length, invalidBars };
}

export const xauUrl = (file: string) => new URL(`${file}.json`, XAU_RAW);
export const crossUrl = (symbol: string, file: string) => new URL(`${symbol}_${file}.json`, CROSS_RAW);
