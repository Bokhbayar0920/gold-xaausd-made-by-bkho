"use client";

import { useEffect, useState } from "react";
import type { ApiError, CandlesResponse } from "@/lib/market-api";
import type { Candle } from "@/lib/types";

export type CandlesState =
  | { status: "loading"; candles: Candle[] }
  | { status: "ready"; candles: Candle[]; meta: Omit<CandlesResponse, "candles"> }
  | { status: "error"; candles: Candle[]; error: string };

/**
 * 7 days of H1 gold candles from our own /api/candles route (Yahoo Finance,
 * server-side). Refetches every minute, matching the server cache: each
 * refresh carries a newer futures quote time, which lets the dashboard
 * match it against a live spot trade at the same moment. A failed refresh
 * keeps the last good candles.
 */
export function useCandles(refreshMs = 60_000): CandlesState {
  const [state, setState] = useState<CandlesState>({ status: "loading", candles: [] });

  useEffect(() => {
    let controller = new AbortController();

    const load = async () => {
      controller.abort();
      const own = new AbortController();
      controller = own;
      try {
        const res = await fetch("/api/candles", { signal: own.signal });
        const body = (await res.json()) as CandlesResponse | ApiError;
        if (!res.ok || "error" in body) {
          throw new Error("error" in body ? body.error : `Candles request failed (HTTP ${res.status}).`);
        }
        const { candles, ...meta } = body;
        // Unchanged quote time means unchanged data: keep the old arrays so nothing re-renders.
        setState((s) => (s.status === "ready" && s.meta.asOf === meta.asOf ? s : { status: "ready", candles, meta }));
      } catch (err) {
        if (own.signal.aborted) return;
        const error = err instanceof Error ? err.message : "Couldn't load chart history.";
        setState((s) => (s.status === "ready" ? s : { status: "error", candles: [], error }));
      }
    };

    load();
    const id = window.setInterval(load, refreshMs);
    return () => {
      window.clearInterval(id);
      controller.abort();
    };
  }, [refreshMs]);

  return state;
}
