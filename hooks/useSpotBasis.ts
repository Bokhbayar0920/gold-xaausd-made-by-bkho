"use client";

import { useEffect, useState } from "react";
import { useNow } from "./useNow";

export interface SpotBasis {
  /** spot − futures, added to every futures price. */
  delta: number;
  /**
   * True when measured against a spot trade at the futures quote's own
   * timestamp. False means measured against the latest spot price, which
   * is off by however far gold moved during Yahoo's quote delay.
   */
  matched: boolean;
  /** Futures quote time the measurement belongs to (ISO). */
  asOf: string;
  /** Futures contract the gap belongs to; a roll changes it. */
  contract: string;
}

interface FuturesQuote {
  lastPrice: number;
  asOf: string;
  name: string; // e.g. "Gold Dec 26"
}

const STORAGE_KEY = "gold-desk:spot-basis";
/** Re-measurements closer than this keep the current gap, so the chart and signal don't churn. */
const MIN_CHANGE = 1;
/** The gap drifts slowly (carry), so a matched one stays usable for a while. */
const STORED_MAX_AGE_MS = 12 * 3_600_000;

function readStored(contract: string): SpotBasis | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as SpotBasis & { savedAt: number };
    const fresh = Date.now() - saved.savedAt < STORED_MAX_AGE_MS;
    return fresh && saved.contract === contract && Number.isFinite(saved.delta) ? { ...saved, matched: true } : null;
  } catch {
    return null;
  }
}

function store(basis: SpotBasis) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...basis, savedAt: Date.now() }));
  } catch {
    // Private mode or full storage: the gap is just re-measured next visit.
  }
}

/**
 * The futures-to-spot gap, measured honestly.
 *
 * Yahoo's futures quote is several minutes old, so "latest spot − latest
 * futures" also captures however far gold moved in that time (tens of
 * dollars around a release). Instead, compare the futures quote with the
 * live spot trade nearest its own timestamp. Until a refreshed quote lands
 * inside the live trade buffer (usually within ~10 minutes of page load),
 * use the last matched gap saved for this contract, else a provisional
 * gap flagged as such.
 */
export function useSpotBasis(
  futures: FuturesQuote | null,
  livePrice: number | null,
  priceAt: (ms: number, toleranceMs?: number) => number | null,
): SpotBasis | null {
  const [basis, setBasis] = useState<SpotBasis | null>(null);
  // Re-check periodically: new trades can make a quote time matchable without any prop changing.
  const now = useNow(15_000);
  const hasLive = livePrice !== null;

  useEffect(() => {
    if (!futures) return;
    const matchedSpot = priceAt(Date.parse(futures.asOf));
    if (matchedSpot !== null) {
      const next: SpotBasis = { delta: matchedSpot - futures.lastPrice, matched: true, asOf: futures.asOf, contract: futures.name };
      setBasis((prev) => {
        const unchanged = prev?.matched && prev.contract === next.contract && Math.abs(prev.delta - next.delta) < MIN_CHANGE;
        if (unchanged) return prev;
        store(next);
        return next;
      });
      return;
    }
    setBasis((prev) => {
      // Keep a matched gap for the same contract until a newer one can be matched.
      if (prev?.matched && prev.contract === futures.name) return prev;
      const saved = readStored(futures.name);
      if (saved) return saved;
      if (livePrice === null) return prev;
      // Provisional: refined as soon as a quote can be matched. Kept stable meanwhile.
      if (prev && !prev.matched && prev.contract === futures.name) return prev;
      return { delta: livePrice - futures.lastPrice, matched: false, asOf: futures.asOf, contract: futures.name };
    });
    // livePrice is read only to seed the provisional gap; re-running on every tick isn't needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [futures?.asOf, futures?.lastPrice, futures?.name, hasLive, now, priceAt]);

  return basis;
}
