"use client";

/**
 * Polls GET /api/mt5/positions for the trading desk (owner only).
 *
 * Cadence: every 3 s while anything is open (positions or pending orders),
 * every 15 s otherwise. After failures it backs off (3 → 6 → 12 → 30 s,
 * reset by a good answer). Nothing runs while the tab is hidden: the
 * request in flight is aborted, and a fresh one goes out the moment the tab
 * comes back. A tick never overlaps a request in flight; refresh() during
 * one queues a single follow-up right after it (so the halt banner shows
 * as soon as an emergency stop returns). Each poll crosses Vercel and the
 * tunnel to the owner's PC, so idling when nobody's looking also saves the
 * tunnel's request allowance.
 *
 * Re-renders: a successful poll that changed nothing renders nothing.
 * `data` keeps its identity when only `updatedAt` moved, positions and
 * orders whose fields didn't change keep theirs (memoized rows skip), and
 * the "Updated hh:mm:ss" time lives in a tiny external store that only the
 * label subscribes to (useLastUpdated).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTrading } from "@/components/trading/TradingProvider";
import type { LivePosition, PendingOrder, PositionsResponse } from "@/lib/mt5-api";

const FAST_MS = 3_000;
const SLOW_MS = 15_000;
const BACKOFF_MS = [3_000, 6_000, 12_000, 30_000];
/** Consecutive failed polls before the data on screen is marked stale. */
const STALE_AFTER = 2;

/** When the last good answer arrived (client ms). Subscribe with useLastUpdated. */
export interface UpdatedStore {
  get: () => number | null;
  subscribe: (onChange: () => void) => () => void;
}

export interface LivePositionsState {
  data: PositionsResponse | null;
  /** The last error message, or null after a good answer. */
  error: string | null;
  /** True until the first answer (good or bad). */
  loading: boolean;
  /** The data on screen is from before the last STALE_AFTER failed polls. */
  stale: boolean;
  updated: UpdatedStore;
  /** Fetch now; if a request is in flight, once more right after it. */
  refresh: () => void;
}

/** Reuse `prev` items whose fields are unchanged, so their identity (and memoized rows) survive. */
function shareItems<T extends { ticket: string }>(prev: T[] | undefined, next: T[]): T[] {
  if (!prev?.length) return next;
  const old = new Map(prev.map((p) => [p.ticket, p]));
  let same = prev.length === next.length;
  const out = next.map((n, i) => {
    const o = old.get(n.ticket);
    const keep = o && JSON.stringify(o) === JSON.stringify(n) ? o : n;
    if (keep !== prev[i]) same = false;
    return keep;
  });
  return same ? prev : out;
}

/** Everything that matters on screen, i.e. all but the bridge's answer time. */
const signature = (d: PositionsResponse) => JSON.stringify({ ...d, updatedAt: undefined });

function merge(prev: PositionsResponse | null, next: PositionsResponse): PositionsResponse {
  if (!prev) return next;
  if (signature(prev) === signature(next)) return prev;
  return {
    ...next,
    positions: shareItems<LivePosition>(prev.positions, next.positions),
    orders: shareItems<PendingOrder>(prev.orders, next.orders),
  };
}

function createUpdatedStore(): UpdatedStore & { set: (t: number) => void } {
  let value: number | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (t) => {
      value = t;
      listeners.forEach((l) => l());
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

/** The time of the last good answer; re-renders only the component that calls it. */
export function useLastUpdated(store: UpdatedStore): number | null {
  return useSyncExternalStore(store.subscribe, store.get, () => null);
}

export function useLivePositions(enabled: boolean): LivePositionsState {
  const { call } = useTrading();
  const [data, setData] = useState<PositionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [loading, setLoading] = useState(true);
  const [updated] = useState(createUpdatedStore);

  const inFlight = useRef<AbortController | null>(null);
  const again = useRef(false);
  const timer = useRef<number | null>(null);
  const alive = useRef(false);
  const busyBook = useRef(false);
  const failCount = useRef(0);
  const pollRef = useRef<() => void>(() => {});

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const schedule = useCallback(() => {
    clearTimer();
    if (!alive.current || document.hidden) return;
    const base = busyBook.current ? FAST_MS : SLOW_MS;
    const wait = failCount.current > 0 ? Math.max(base === SLOW_MS ? SLOW_MS : 0, BACKOFF_MS[Math.min(failCount.current, BACKOFF_MS.length) - 1]) : base;
    timer.current = window.setTimeout(() => pollRef.current(), wait);
  }, []);

  const poll = useCallback(async () => {
    if (!alive.current) return;
    if (inFlight.current) {
      again.current = true;
      return;
    }
    clearTimer();
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    const res = await call<PositionsResponse>("/api/mt5/positions", { method: "GET", signal: ctrl.signal });
    if (inFlight.current === ctrl) inFlight.current = null;
    // Aborted (tab hidden or unmounted): drop the answer; whoever aborted decides what's next.
    if (ctrl.signal.aborted || !alive.current) return;
    if ("data" in res) {
      busyBook.current = res.data.positions.length > 0 || res.data.orders.length > 0;
      failCount.current = 0;
      setData((prev) => merge(prev, res.data));
      setError(null);
      setFailures(0);
      updated.set(Date.now());
    } else {
      failCount.current += 1;
      setError(res.error);
      setFailures(failCount.current);
    }
    setLoading(false);
    if (again.current) {
      again.current = false;
      void pollRef.current();
      return;
    }
    schedule();
  }, [call, schedule, updated]);

  useEffect(() => {
    pollRef.current = () => void poll();
  }, [poll]);

  useEffect(() => {
    if (!enabled) return;
    alive.current = true;
    void poll();
    const stopAll = () => {
      clearTimer();
      again.current = false;
      inFlight.current?.abort();
      inFlight.current = null;
    };
    const onVisibility = () => {
      if (document.hidden) stopAll();
      else void poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      stopAll();
    };
  }, [enabled, poll]);

  const refresh = useCallback(() => {
    void poll();
  }, [poll]);

  const stale = data !== null && failures >= STALE_AFTER;
  return useMemo(
    () => ({
      data: enabled ? data : null,
      error: enabled ? error : null,
      loading: enabled && loading,
      stale,
      updated,
      refresh,
    }),
    [enabled, data, error, loading, stale, updated, refresh],
  );
}
