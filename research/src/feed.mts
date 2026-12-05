// Offline history feed: loads the raw MT5 files written by research/tools/fetch_mt5_history.py and answers
// "what would the production feed have shown at instant `now`?" WITHOUT leaking the future.
//
// READ-ONLY and isolated: it reads research/data/raw and imports no production server code, database, network
// or alerting module (tests/research-isolation.test.mts enforces that).
import { readFileSync } from "node:fs";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import type { Candle } from "../../lib/types.ts";
import { serverOffsetHours } from "./time.mts";

const RAW = new URL("../data/raw/", import.meta.url);

/** The raw file each chart timeframe comes from. */
const FILE: Record<ChartTimeframe, string> = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1H": "H1", "4H": "H4", "1D": "D1", "1W": "W1" };

/**
 * How many bars the production feed asks the bridge for (lib/server/mt5.ts MT5_BARS). Copied, not imported, because
 * that module is server code; tests/research-isolation.test.mts fails if the two ever differ.
 */
export const PRODUCTION_BARS: Record<ChartTimeframe, number> = { "1m": 1500, "5m": 1500, "15m": 1000, "30m": 1000, "1H": 1500, "4H": 1000, "1D": 600, "1W": 300 };

/** The most recent live-spread logic of lib/server/mt5.ts liveSpread (a tick spread of 0 or above $5 falls back). */
export const MAX_SPREAD = 5;

export interface Series {
  tf: ChartTimeframe;
  /** Bid-based candles, `time` = bar open in UTC epoch seconds (server clock converted with research/src/time.mts). */
  candles: Candle[];
  /** The MT5 `spread` field of each bar, in dollars (points x point). 0 means "not recorded". */
  spreadUsd: number[];
  /** Hours the server clock was ahead of UTC at each bar (2 or 3), per the validated model in time.mts. */
  offsetHours: number[];
}

export function loadSeries(tf: ChartTimeframe): Series {
  const raw = JSON.parse(readFileSync(new URL(`${FILE[tf]}.json`, RAW), "utf8")) as { meta: { point: number }; rows: number[][] };
  const point = raw.meta.point;
  const candles: Candle[] = [];
  const spreadUsd: number[] = [];
  const offsetHours: number[] = [];
  for (const [t, o, h, l, c, , sp] of raw.rows) {
    const off = serverOffsetHours(t);
    candles.push({ time: t - off * 3600, open: o, high: h, low: l, close: c });
    spreadUsd.push(Math.round(sp * point * 100) / 100);
    offsetHours.push(off);
  }
  return { tf, candles, spreadUsd, offsetHours };
}

/** Index of the last bar with `time <= sec` (-1 if none). Candles are sorted by time. */
export function lastAtOrBefore(candles: Candle[], sec: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= sec) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export interface Slice {
  bars: Candle[];
  /** Index (in the full series) of the slice's last bar, or -1. */
  last: number;
  /** The last bar was still forming at `now`: it was replaced by a flat bar at its open (the only thing known then). */
  forming: boolean;
}

/**
 * The bars a live feed would hold at `nowSec`: everything opened by then, the newest PRODUCTION_BARS of them. A bar that
 * has opened but not closed is "forming": a live feed knows only its open so far, so it is rebuilt flat at that open.
 * Using the finished bar's real high/low/close here would leak the future.
 */
export function sliceAt(s: Series, nowSec: number, count = PRODUCTION_BARS[s.tf]): Slice {
  const period = TIMEFRAME_SECONDS[s.tf];
  const last = lastAtOrBefore(s.candles, nowSec);
  if (last < 0) return { bars: [], last, forming: false };
  const bars = s.candles.slice(Math.max(0, last + 1 - count), last + 1);
  const tail = bars[bars.length - 1];
  const forming = tail.time + period > nowSec;
  if (forming) bars[bars.length - 1] = { time: tail.time, open: tail.open, high: tail.open, low: tail.open, close: tail.open };
  return { bars, last, forming };
}
