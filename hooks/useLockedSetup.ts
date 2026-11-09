"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ActiveSetup, PreviewSetupState, SetupState } from "@/lib/signal/setups/types";

const LOCK_KEY = "gold-desk:locked-setup";
const DONE_KEY = "gold-desk:finished-setups";
/** How often the locked setup is checked against the live price. */
export const LOCK_CHECK_MS = 100;

export interface LockedSetup extends ActiveSetup {
  /** UTC ISO: when this device locked the numbers. */
  lockedAt: string;
}

export interface FinishedSetup {
  setup: LockedSetup;
  outcome: "target" | "stop";
  at: string;
}

const isLocked = (v: unknown): v is LockedSetup => {
  const s = v as LockedSetup | null;
  return (
    !!s &&
    typeof s.id === "string" &&
    (s.side === "long" || s.side === "short") &&
    !!s.levels &&
    [s.levels.entry, s.levels.stopLoss, s.levels.takeProfit].every((n) => typeof n === "number" && Number.isFinite(n))
  );
};

function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the lock still holds for this page view.
  }
}

/**
 * "Set and forget": the first time an active setup arrives, its entry, stop
 * and take profit are locked on this device and shown unchanged, whatever the
 * server sends afterwards, until the setup ends. It ends when:
 *   - the live price reaches the stop or the target (checked every 100 ms), or
 *   - the server reports that setup as closed (its candles hit a level, e.g.
 *     while this page was closed).
 * A finished setup is never locked again, even if a lagging response still
 * lists it as active. Only then can the next setup be locked: one at a time.
 *
 * `enabled` is false for signed-out visitors (they get no levels to lock).
 */
export function useLockedSetup(
  state: SetupState | PreviewSetupState | null,
  enabled: boolean,
  getPrice: () => number | null,
): { locked: LockedSetup | null; finished: FinishedSetup | null } {
  const [locked, setLocked] = useState<LockedSetup | null>(null);
  const [finished, setFinished] = useState<FinishedSetup | null>(null);
  const lockedRef = useRef<LockedSetup | null>(null);
  const doneRef = useRef<string[]>([]);
  const priceRef = useRef(getPrice);
  useEffect(() => {
    priceRef.current = getPrice;
  }, [getPrice]);

  const apply = useCallback((next: LockedSetup | null) => {
    lockedRef.current = next;
    setLocked(next);
    writeJson(LOCK_KEY, next);
  }, []);

  const finish = useCallback(
    (setup: LockedSetup, outcome: FinishedSetup["outcome"]) => {
      doneRef.current = [setup.id, ...doneRef.current.filter((id) => id !== setup.id)].slice(0, 50);
      writeJson(DONE_KEY, doneRef.current);
      setFinished({ setup, outcome, at: new Date().toISOString() });
      apply(null);
    },
    [apply],
  );

  // Restore what this device had locked (and which setups already finished).
  useEffect(() => {
    const done = readJson(DONE_KEY);
    doneRef.current = Array.isArray(done) ? done.filter((x): x is string => typeof x === "string") : [];
    const saved = readJson(LOCK_KEY);
    if (isLocked(saved) && !doneRef.current.includes(saved.id)) apply(saved);
    else writeJson(LOCK_KEY, null);
  }, [apply]);

  // Each server answer: release a lock the server saw finish, or lock a new setup if none is held.
  useEffect(() => {
    if (!enabled || !state) return;
    const current = lockedRef.current;
    if (current) {
      const done = state.closed.find((c) => c.id === current.id);
      if (done) finish(current, done.outcome);
      return; // otherwise unchanged until its stop or target
    }
    const next = state.setup;
    if (next && "levels" in next && !doneRef.current.includes(next.id)) {
      apply({ ...next, lockedAt: new Date().toISOString() });
      setFinished(null);
    }
  }, [state, enabled, apply, finish]);

  // Every 100 ms: has the live price reached the locked stop or target?
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => {
      const s = lockedRef.current;
      const price = priceRef.current();
      if (!s || price === null) return;
      const long = s.side === "long";
      if (long ? price <= s.levels.stopLoss : price >= s.levels.stopLoss) finish(s, "stop");
      else if (long ? price >= s.levels.takeProfit : price <= s.levels.takeProfit) finish(s, "target");
    }, LOCK_CHECK_MS);
    return () => window.clearInterval(id);
  }, [enabled, finish]);

  return { locked: enabled ? locked : null, finished: enabled ? finished : null };
}
