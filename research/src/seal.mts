// Out-of-sample reservation. ONE calendar cut for every chart (a per-chart cut would let a chart's development data
// overlap another chart's sealed period, so the same price move would be seen in development and in the reserve).
//
// Eligible period = the span of the deepest chart the engines can run on (1H): first poll after the warm-up to the end
// of its last bar. The sealed part is the most recent PROTOCOL.oosFraction of it, snapped DOWN to a Sunday 00:00 UTC
// (the market is closed then, so no bar straddles the cut). Development code gets candles through developmentSeries(),
// which returns only bars that closed before the cut; outcome tracking stops there (execution.mts censors the rest).
import type { Series } from "./feed.mts";
import { PROTOCOL } from "./protocol.mts";

export interface Seal {
  firstEligibleEpoch: number;
  endEligibleEpoch: number;
  cutEpoch: number;
}

export function computeSeal(h1: Series, fraction: number = PROTOCOL.oosFraction, warmup: number = PROTOCOL.warmupPolls): Seal {
  const first = h1.candles[warmup].time;
  const end = h1.candles[h1.candles.length - 1].time + 3600;
  const raw = end - fraction * (end - first);
  const day = Math.floor(raw / 86400) * 86400;
  const cut = day - new Date(day * 1000).getUTCDay() * 86400; // back to Sunday 00:00 UTC
  return { firstEligibleEpoch: first, endEligibleEpoch: end, cutEpoch: cut };
}

/** Bars that CLOSED before the cut. The sealed period is not reachable through this. */
export function developmentSeries(s: Series, cutEpoch: number, period: number): Series {
  let n = s.candles.length;
  while (n > 0 && s.candles[n - 1].time + period > cutEpoch) n--;
  return { tf: s.tf, candles: s.candles.slice(0, n), spreadUsd: s.spreadUsd.slice(0, n), offsetHours: s.offsetHours.slice(0, n) };
}

export const segmentOf = (triggerCloseEpoch: number, cutEpoch: number): "development" | "sealed" => (triggerCloseEpoch <= cutEpoch ? "development" : "sealed");
