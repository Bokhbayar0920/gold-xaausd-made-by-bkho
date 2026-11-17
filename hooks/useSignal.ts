"use client";

import { useEffect, useRef, useState } from "react";
import type { ApiError, SignalResponse } from "@/lib/market-api";
import type { SizingInput } from "@/lib/types";
import { DEFAULT_MODE, type TradingMode } from "@/lib/signal/modes";
import type { Strategy } from "@/lib/signal/strategy";

/** Levels move when the mode's entry candle closes: M5 for scalps, M30 for day trades, H4 for swings. */
const REFRESH_MS: Record<TradingMode, number> = { scalp: 60_000, day: 2 * 60_000, swing: 5 * 60_000 };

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
  /** Scalp, day trade or swing. Changing it refetches; the last signal stays on screen meanwhile. */
  mode?: TradingMode;
  /** Which setup engine: Strict Trend (default) or Active / Range. Changing it refetches. */
  /** The engine view the user picked; null: the server's primary engine. */
  strategy?: Strategy | null;
  /** Override the mode's refresh interval. */
  refreshMs?: number;
  /**
   * Account balance and risk % for the risk agent's lot size. Sent as request headers,
   * not in the URL, so the balance stays out of server request logs. Changing it refetches:
   * pass a debounced value.
   */
  sizing?: SizingInput | null;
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
  { getSpot, getAccessToken, userId = null, graceMs = 3000, mode = DEFAULT_MODE, strategy = null, refreshMs, sizing = null }: Options = {},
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
  // A primitive key, so a new object with the same numbers doesn't refetch.
  const sizingKey = sizing ? `${sizing.balance}|${sizing.riskPercent}` : null;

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
        params.set("mode", mode);
        // No choice: the server shows its primary engine.
        if (strategy) params.set("strategy", strategy);
        if (shiftKey !== null) params.set("shift", String(shiftKey));
        const spot = getSpot?.();
        if (spot != null) params.set("spot", spot.toFixed(2));
        const query = `?${params}`;
        const token = await getAccessToken?.();
        const res = await fetch(`/api/signal${query}`, {
          signal: own.signal,
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            // Only with a session: signed-out previews drop the size anyway, so the balance needn't leave the device.
            ...(token && sizingKey ? { "X-Account-Balance": String(sizing!.balance), "X-Risk-Percent": String(sizing!.riskPercent) } : {}),
          },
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
    const id = window.setInterval(load, refreshMs ?? REFRESH_MS[mode]);
    return () => {
      window.clearInterval(id);
      controller.abort();
    };
    // getSpot and getAccessToken are read at fetch time; userId triggers the refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, shiftKey, refreshMs, userId, mode, strategy, sizingKey]);

  return state;
}
