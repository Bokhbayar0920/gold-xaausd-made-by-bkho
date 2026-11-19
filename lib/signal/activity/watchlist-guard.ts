/**
 * Stale PRE-SIGNAL fix, applied OUTSIDE the multi-regime engine (lib/signal/multi stays unchanged and
 * frozen for the forward test). The engine resolves a watch item on its own chart's closed bars, so a
 * 15m item can still read "early" after price has crossed its cancel level on faster data. Here, any
 * item whose cancel level was crossed by a 5-minute bar that closed after it formed, or by the live
 * price, is marked "invalidated" at once.
 */
import type { Candle } from "../../types";
import type { EarlySetup } from "../multi/types";

export function guardWatchlist(list: EarlySetup[], bars5: Candle[] | undefined, nowSec: number, livePrice?: number | null): EarlySetup[] {
  return list.map((e) => {
    if (e.status !== "early" || e.side === null || e.invalidationLevel === null) return e;
    const level = e.invalidationLevel;
    const crossed = (low: number, high: number) => (e.side === "long" ? low <= level : high >= level);
    const since = Date.parse(e.since) / 1000;
    for (const b of bars5 ?? []) {
      if (b.time < since || b.time + 300 > nowSec) continue;
      if (crossed(b.low, b.high)) return { ...e, status: "invalidated" as const };
    }
    if (livePrice !== null && livePrice !== undefined && Number.isFinite(livePrice) && crossed(livePrice, livePrice)) return { ...e, status: "invalidated" as const };
    return e;
  });
}
