// Frozen rules of the forward test (FORWARD_PROTOCOL.md). Pure functions: importing this module reads no data file.
// The strategy definitions themselves are evaluation/book-strategies/strategies.mts, unchanged and hash-pinned with this file.
// Offline paper tracking on demo-feed bars: not verified trading performance, never an order.
import { readFileSync } from "node:fs";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import type { Candle } from "../../lib/types.ts";
import { releaseWindowAt } from "../../lib/signal/calendar.ts";
import { mirror } from "../../lib/signal/setups/ta.ts";
import { serverToUtc } from "../../research/src/time.mts";
import { features, STRATEGIES, type Feat } from "../book-strategies/strategies.mts";

/** Rules are frozen at this instant; only bars that CLOSE after it can open a tracked trade (a future whole-day boundary). */
export const FREEZE_UTC = "2026-12-09T00:00:00Z";
export const FREEZE = Date.parse(FREEZE_UTC) / 1000;
/** One declared cost for every track and chart, identical to the development runs (dollars per ounce). */
export const SPREAD = 0.3;
export const WARM = 210;
export const CHARTS: ChartTimeframe[] = ["1H", "4H", "1D"];
/** The product's gates, copied (not imported) so an unrelated edit of lib/signal/live cannot change this test. */
export const GATES = { minRiskAtr: 0.5, maxRiskAtr: 4, rr: 2, maxSpreadRiskShare: 0.2, maxSpreadAtr: 0.5, newsBeforeMin: 30, newsAfterMin: 15 } as const;

/** `book`: a detector of strategies.mts; `live`: the product engine (live.mts). `alpha` is the declared one-sided level of the verdict. */
export interface Track { id: string; kind: "book" | "live"; base: string; exit: "bracket" | "book"; label: string; primary: boolean; alpha: number }
/**
 * Family A (books): L3B (Lien's own exit, no target) is the single PRIMARY hypothesis (alpha 0.05); the six fixed-2R brackets are
 * secondary (0.05/6). Family B (the product engine, answered separately): LIVE and LIVEB, 0.05/2 each. Only the book tracks' base
 * detectors are in strategies.mts.
 */
export const TRACKS: Track[] = [
  { id: "L3B", kind: "book", base: "L3", exit: "book", label: "perfect order, book exit (primary)", primary: true, alpha: 0.05 },
  ...STRATEGIES.map((s) => ({ id: s.id, kind: "book" as const, base: s.id, exit: "bracket" as const, label: `${s.label} (fixed 2R)`, primary: false, alpha: 0.05 / 6 })),
  { id: "LIVE", kind: "live", base: "engine", exit: "bracket", label: "product engine, own exits (stop / target / close beyond the structure)", primary: false, alpha: 0.025 },
  { id: "LIVEB", kind: "live", base: "engine", exit: "bracket", label: "product engine as a plain SL/TP bracket", primary: false, alpha: 0.025 },
];

export interface Bars { tf: ChartTimeframe; bars: Candle[]; spreadUsd: number[]; fetchedAt: number }
const FILE: Partial<Record<ChartTimeframe, string>> = { "1H": "H1", "4H": "H4", "1D": "D1", "1W": "W1" };

/** Closed bars only, broker server clock converted to UTC with research/src/time.mts. */
export function loadBars(tf: ChartTimeframe): Bars {
  const raw = JSON.parse(readFileSync(new URL(`data/${FILE[tf]}.json`, import.meta.url), "utf8")) as { meta: { point: number; fetchedAtUtc: string }; rows: number[][] };
  const fetchedAt = Date.parse(raw.meta.fetchedAtUtc) / 1000;
  const period = TIMEFRAME_SECONDS[tf];
  const bars: Candle[] = [];
  const spreadUsd: number[] = [];
  let prev = -Infinity;
  for (const [t, o, h, l, c, , sp] of raw.rows) {
    const time = serverToUtc(t);
    if (time <= prev) throw new Error(`${tf}: bars not strictly increasing at ${time}`);
    prev = time;
    if (time + period > fetchedAt) continue; // still forming when fetched
    bars.push({ time, open: o, high: h, low: l, close: c });
    spreadUsd.push(Math.round(sp * raw.meta.point * 100) / 100);
  }
  return { tf, bars, spreadUsd, fetchedAt };
}

export const newsBlocked = (tf: ChartTimeframe, closeSec: number) =>
  TIMEFRAME_SECONDS[tf] <= 3600 && releaseWindowAt(closeSec * 1000, GATES.newsBeforeMin, GATES.newsAfterMin) !== null;

export const admit = (atr: number, risk: number) =>
  atr > 0 && risk >= GATES.minRiskAtr * atr && risk <= GATES.maxRiskAtr * atr && SPREAD <= GATES.maxSpreadRiskShare * risk && SPREAD <= GATES.maxSpreadAtr * atr;

export interface FTrade {
  key: string;
  track: string;
  tf: ChartTimeframe;
  side: "long" | "short";
  /** Close time of the signal bar = the moment the signal could first be seen (UTC epoch seconds). */
  entryTime: number;
  fill: number;
  stop: number;
  target: number | null;
  risk: number;
  riskAtr: number;
  observedSpreadUsd: number;
  status: "open" | "closed";
  exit?: "stop" | "target" | "book" | "invalidation";
  exitTime?: number;
  r?: number;
}

const featCache = new Map<string, { long: Feat; short: Feat }>();
function featuresOf(b: Bars) {
  const k = `${b.tf}:${b.bars.length}:${b.bars[b.bars.length - 1]?.time}`;
  let f = featCache.get(k);
  if (!f) featCache.set(k, (f = { long: features(b.bars), short: features(mirror(b.bars)) }));
  return f;
}

/** Deterministic replay of one track on one chart from the freeze. Same inputs always give the same trades; the ledger records first observations and flags any later disagreement. */
export function replay(track: Track, data: Bars, from: number = FREEZE): FTrade[] {
  if (track.kind !== "book") throw new Error(`${track.id} is not a book track`);
  const detect = STRATEGIES.find((s) => s.id === track.base)!.detect;
  const period = TIMEFRAME_SECONDS[data.tf];
  const f = featuresOf(data);
  const n = data.bars.length;
  const out: FTrade[] = [];
  for (let i = WARM; i < n; i++) {
    const close = data.bars[i].time + period;
    if (close <= from || newsBlocked(data.tf, close)) continue;
    for (const side of ["long", "short"] as const) {
      const s = f[side];
      const stop = detect(s, i);
      if (stop === null || !Number.isFinite(stop)) continue;
      const fill = s.b[i].close + SPREAD;
      const risk = fill - stop;
      if (!admit(s.atr[i], risk)) continue;
      const sign = side === "long" ? 1 : -1; // mirrored prices are negated; report real prices
      const target = track.exit === "bracket" ? fill + GATES.rr * risk : null;
      const t: FTrade = {
        key: `${track.id}:${data.tf}:${side}:${close}`,
        track: track.id,
        tf: data.tf,
        side,
        entryTime: close,
        fill: sign * fill,
        stop: sign * stop,
        target: target === null ? null : sign * target,
        risk,
        riskAtr: risk / s.atr[i],
        observedSpreadUsd: data.spreadUsd[i],
        status: "open",
      };
      let done: { k: number; px: number; exit: "stop" | "target" | "book"; at: number } | null = null;
      for (let k = i + 1; k < n && !done; k++) {
        const c = s.b[k];
        if (c.low <= stop) done = { k, px: Math.min(stop, c.open), exit: "stop", at: c.time };
        else if (target !== null && c.high >= target) done = { k, px: target, exit: "target", at: c.time };
        else if (track.exit === "book" && !s.stack[k] && k + 1 < n) done = { k: k + 1, px: s.b[k + 1].open, exit: "book", at: s.b[k + 1].time };
      }
      if (!done) {
        out.push(t);
        return out; // still open at the end of the data: nothing later can be known
      }
      out.push({ ...t, status: "closed", exit: done.exit, exitTime: done.at, r: (done.px - fill) / risk });
      i = done.k;
      break;
    }
  }
  return out;
}
