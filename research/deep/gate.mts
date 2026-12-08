// Deep Research Engine, layer L2: the cut gate. Offline, read-only, descriptive; no signal, no backtest.
//
// There is ONE calendar cut for every source (research/reports/oos-seal.json, Sunday 00:00 UTC, market closed, so DST cannot
// move it). Bars go through the existing seal.developmentSeries (bars that CLOSED before the cut); dated records go through
// gateAvailable (availableAt <= cut). This file adds no second cut implementation: it reads the sealed cut and applies it.
import { readFileSync } from "node:fs";
import type { Series } from "../src/feed.mts";
import { developmentSeries } from "../src/seal.mts";

export interface Cut {
  epoch: number;
  utc: string;
  source: string;
}

/** The sealed cut, read from the committed seal report (never hardcoded here). */
export function loadCut(): Cut {
  const raw = JSON.parse(readFileSync(new URL("../reports/oos-seal.json", import.meta.url), "utf8")) as { cutEpoch: number; cutUtc: string };
  if (!Number.isInteger(raw.cutEpoch) || raw.cutEpoch % 86400 !== 0 || new Date(raw.cutEpoch * 1000).getUTCDay() !== 0) throw new Error("oos-seal.json: the cut must be a Sunday 00:00 UTC");
  if (new Date(raw.cutEpoch * 1000).toISOString() !== raw.cutUtc) throw new Error("oos-seal.json: cutEpoch and cutUtc disagree");
  return { epoch: raw.cutEpoch, utc: raw.cutUtc, source: "research/reports/oos-seal.json" };
}

/** A bar series plus the columns the deep engine keeps. `tickVolume` is the broker's tick count per bar (demo server), never traded volume. */
export interface DeepSeries extends Series {
  symbol: string;
  /** MT5 tick_volume per bar. */
  tickVolume: number[];
  /** Price per point (MT5 `point`); `spreadUsd` is points x point in the symbol's own price units (not dollars for FX). */
  point: number;
}

/**
 * Applies the existing development gate to every parallel array. `developmentSeries` slices candles, spreadUsd and offsetHours;
 * the extra arrays are cut to the same length (the gate keeps a prefix).
 */
export function gateSeries(s: DeepSeries, cutEpoch: number, period: number): DeepSeries {
  const dev = developmentSeries(s, cutEpoch, period);
  return { ...dev, symbol: s.symbol, point: s.point, tickVolume: s.tickVolume.slice(0, dev.candles.length) };
}

/** Throws unless every bar closed at or before the cut and times strictly increase (so no bar reaches into the reserve). */
export function assertDevelopment(s: DeepSeries, cutEpoch: number, period: number): void {
  const n = s.candles.length;
  if (s.spreadUsd.length !== n || s.offsetHours.length !== n || s.tickVolume.length !== n) throw new Error(`${s.symbol} ${s.tf}: parallel arrays differ in length`);
  for (let i = 0; i < n; i++) {
    if (s.candles[i].time + period > cutEpoch) throw new Error(`${s.symbol} ${s.tf}: bar ${i} closes after the cut`);
    if (i > 0 && s.candles[i].time <= s.candles[i - 1].time) throw new Error(`${s.symbol} ${s.tf}: times do not strictly increase at ${i}`);
  }
}

export interface Dated {
  /** UTC seconds the value was verifiably public; null = unknown, never guessed. */
  availableAt: number | null;
}

/**
 * Records usable before the cut: availability verified and not after it. Unknown availability is excluded, not assumed.
 * (Per-step `availableAt <= asOf` is enforced separately by market-context; this is the global cut.)
 */
export function gateAvailable<T extends Dated>(records: T[], cutEpoch: number): { kept: T[]; unknownAvailability: number; afterCut: number } {
  const kept: T[] = [];
  let unknownAvailability = 0;
  let afterCut = 0;
  for (const r of records) {
    if (r.availableAt === null) unknownAvailability++;
    else if (r.availableAt > cutEpoch) afterCut++;
    else kept.push(r);
  }
  return { kept, unknownAvailability, afterCut };
}
