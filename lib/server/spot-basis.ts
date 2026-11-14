/**
 * The futures-to-spot gap for server-side work (the background alert job),
 * measured the same way as the dashboard (hooks/useSpotBasis.ts): the spot
 * trade nearest the futures quote's own timestamp, within 30 seconds. Yahoo's
 * quote is minutes old, so "latest spot − latest futures" would also count
 * however far gold moved meanwhile; that's only the fallback, flagged as such.
 */

import "server-only";
export type SpotTrade = [t: number, p: number];

export interface ServerBasis {
  /** spot − futures, added to every futures price. */
  delta: number;
  /** Measured at the futures quote's own time (true), or against the latest spot (false). */
  matched: boolean;
  /** The latest spot price. */
  spot: number;
}

const MATCH_TOLERANCE_MS = 30_000;
/** A gap larger than this share of the price is bad data, not a basis. */
const MAX_FRACTION = 0.03;

/** Validated trades from an untrusted body: [UNIX ms, price] pairs, oldest first, at most 5,000. */
export function parseTrades(v: unknown): SpotTrade[] | null {
  if (!Array.isArray(v) || v.length > 5000) return null;
  const out: SpotTrade[] = [];
  for (const x of v) {
    if (!Array.isArray(x) || x.length !== 2) return null;
    const [t, p] = x;
    if (typeof t !== "number" || typeof p !== "number" || !Number.isFinite(t) || !Number.isFinite(p) || p <= 0 || t <= 0) return null;
    out.push([t, p]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

export function basisFrom(trades: SpotTrade[], futures: { lastPrice: number; asOfMs: number }): ServerBasis | null {
  const latest = trades.at(-1);
  if (!latest || !(futures.lastPrice > 0)) return null;
  let best: SpotTrade | null = null;
  for (const t of trades) if (!best || Math.abs(t[0] - futures.asOfMs) < Math.abs(best[0] - futures.asOfMs)) best = t;
  const matched = best !== null && Math.abs(best[0] - futures.asOfMs) <= MATCH_TOLERANCE_MS;
  const delta = (matched ? best![1] : latest[1]) - futures.lastPrice;
  if (Math.abs(delta) > futures.lastPrice * MAX_FRACTION) return null;
  return { delta, matched, spot: latest[1] };
}
