"use client";

import { useEffect, useRef, useState } from "react";
import type { ApiError, SignalResponse } from "@/lib/market-api";

export type SignalState =
  | { status: "loading" }
  | { status: "ready"; data: SignalResponse }
  | { status: "error"; error: string };

interface Options {
  /** Supabase access token for the full signal; without one the server sends a preview. */
  getAccessToken?: () => Promise<string | null>;
  /** Changes on sign-in/out, which refetches immediately. */
  userId?: string | null;
  /** Latest live spot price, read at fetch time so the signal is measured against what's on screen. */
  getSpot?: () => number | null;
  /** How long to wait for a live price (and so a spot shift) before computing in futures terms. */
  graceMs?: number;
  /** Levels only move when a candle closes; this catches each new hour promptly. */
  refreshMs?: number;
}

/**
 * The trading signal from /api/signal. Pass the same futures-to-spot
 * `shift` the chart uses so levels and text match the screen. While the
 * shift is unknown, waits briefly for the first live trade; after that it
 * computes in futures terms and refetches once the shift arrives.
 * A failed refresh keeps the last good signal.
 */
export function useSignal(
  shift: number | null,
  { getSpot, getAccessToken, userId = null, graceMs = 3000, refreshMs = 2 * 60_000 }: Options = {},
): SignalState {
  const [state, setState] = useState<SignalState>({ status: "loading" });
  const [graceOver, setGraceOver] = useState(false);
  const lastUserId = useRef(userId);

  useEffect(() => {
    const id = window.setTimeout(() => setGraceOver(true), graceMs);
    return () => window.clearTimeout(id);
  }, [graceMs]);

  // Round so tiny float differences don't refetch.
  const shiftKey = shift === null ? null : Math.round(shift * 100) / 100;
  const ready = shiftKey !== null || graceOver;

  useEffect(() => {
    if (!ready) return;
    // Signing in or out invalidates what's on screen: a full signal must not
    // outlive the session, and a preview shouldn't linger after sign-in.
    if (lastUserId.current !== userId) {
      lastUserId.current = userId;
      setState({ status: "loading" });
    }
    let controller = new AbortController();

    const load = async () => {
      controller.abort();
      const own = new AbortController();
      controller = own;
      try {
        const params = new URLSearchParams();
        if (shiftKey !== null) params.set("shift", String(shiftKey));
        const spot = getSpot?.();
        if (spot != null) params.set("spot", spot.toFixed(2));
        const query = params.size > 0 ? `?${params}` : "";
        const token = await getAccessToken?.();
        const res = await fetch(`/api/signal${query}`, {
          signal: own.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        const body = (await res.json()) as SignalResponse | ApiError;
        if (!res.ok || "error" in body) {
          throw new Error("error" in body ? body.error : `Signal request failed (HTTP ${res.status}).`);
        }
        if (own.signal.aborted) return;
        setState({ status: "ready", data: body });
      } catch (err) {
        if (own.signal.aborted) return;
        const error = err instanceof Error ? err.message : "Couldn't load the signal.";
        // Keep the last good signal on a failed refresh, but never a full one for a signed-out user.
        setState((s) =>
          s.status === "ready" && !(s.data.access === "full" && userId === null) ? s : { status: "error", error },
        );
      }
    };

    load();
    const id = window.setInterval(load, refreshMs);
    return () => {
      window.clearInterval(id);
      controller.abort();
    };
    // getSpot and getAccessToken are read at fetch time; userId triggers the refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, shiftKey, refreshMs, userId]);

  return state;
}
