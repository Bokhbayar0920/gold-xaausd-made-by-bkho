"use client";

/**
 * The signed-in user's saved trades (/api/trades): watched in the background for their TP / SL,
 * which closes them and sends a Telegram alert (lib/server/user-trades.ts). Loaded once the
 * account may use alerts (Premium), refreshed every minute while the page is visible, so a trade
 * the background check closed shows as closed here too.
 */
import { useCallback, useEffect, useState } from "react";
import type { CloseTradeRequest, SaveTradeRequest, SavedTrade, TradesResponse } from "@/lib/user-trades";

const REFRESH_MS = 60_000;

export type SaveOutcome = "saved" | "already" | "limit" | "premium" | "failed";

export interface SavedTrades {
  /** Null until loaded. */
  trades: SavedTrade[] | null;
  save: (trade: SaveTradeRequest) => Promise<SaveOutcome>;
  /** Close by hand at `price` (the live price, for the record). False when it failed. */
  close: (id: string, price: number) => Promise<boolean>;
}

export function useSavedTrades({
  enabled,
  getAccessToken,
}: {
  /** Signed in with alert access (Premium, the admin or the owner). */
  enabled: boolean;
  getAccessToken: () => Promise<string | null>;
}): SavedTrades | null {
  const [trades, setTrades] = useState<SavedTrade[] | null>(null);
  const [shownFor, setShownFor] = useState(enabled);
  if (shownFor !== enabled) {
    setShownFor(enabled);
    if (!enabled) setTrades(null);
  }

  const request = useCallback(
    async (path: string, method: string, body?: unknown): Promise<Response> => {
      const token = await getAccessToken();
      if (!token) throw new Error("signed out");
      return fetch(path, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    },
    [getAccessToken],
  );

  const load = useCallback(async () => {
    const res = await request("/api/trades", "GET");
    if (res.ok) setTrades(((await res.json()) as TradesResponse).trades);
  }, [request]);

  useEffect(() => {
    if (!enabled) return;
    load().catch(() => {});
    const timer = window.setInterval(() => document.visibilityState === "visible" && load().catch(() => {}), REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && load().catch(() => {});
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, load]);

  const save = useCallback(
    async (trade: SaveTradeRequest): Promise<SaveOutcome> => {
      try {
        const res = await request("/api/trades", "POST", trade);
        if (res.status === 409) return "limit";
        if (res.status === 403) return "premium";
        if (!res.ok) return "failed";
        const body = (await res.json()) as TradesResponse;
        setTrades(body.trades);
        return body.saved === "existing" ? "already" : "saved";
      } catch {
        return "failed";
      }
    },
    [request],
  );

  const close = useCallback(
    async (id: string, price: number): Promise<boolean> => {
      try {
        const res = await request(`/api/trades/${id}`, "PATCH", { status: "closed", price } satisfies CloseTradeRequest);
        if (!res.ok) return false;
        setTrades(((await res.json()) as TradesResponse).trades);
        return true;
      } catch {
        return false;
      }
    },
    [request],
  );

  return enabled ? { trades, save, close } : null;
}
