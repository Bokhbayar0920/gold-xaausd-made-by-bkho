"use client";

import { useEffect, useRef, useState } from "react";
import type { ApiError, HistoryResponse } from "@/lib/market-api";

export type TrackRecordState =
  | { status: "loading" }
  | { status: "ready"; data: HistoryResponse }
  | { status: "error"; error: string };

/**
 * The signal track record from /api/history. Sends the access token when
 * signed in (for per-signal prices) and refetches on sign-in/out.
 */
export function useTrackRecord(
  getAccessToken: () => Promise<string | null>,
  userId: string | null,
  refreshMs = 5 * 60_000,
): TrackRecordState {
  const [state, setState] = useState<TrackRecordState>({ status: "loading" });
  const lastUserId = useRef(userId);

  useEffect(() => {
    // Per-signal prices belong to the session that fetched them.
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
        const token = await getAccessToken();
        const res = await fetch("/api/history", {
          signal: own.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        const body = (await res.json()) as HistoryResponse | ApiError;
        if (!res.ok || "error" in body) {
          throw new Error("error" in body ? body.error : `Track record request failed (HTTP ${res.status}).`);
        }
        if (own.signal.aborted) return;
        setState({ status: "ready", data: body });
      } catch (err) {
        if (own.signal.aborted) return;
        const error = err instanceof Error ? err.message : "Couldn't load the track record.";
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
  }, [getAccessToken, userId, refreshMs]);

  return state;
}
