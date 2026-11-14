"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, TrackRecordResponse } from "@/lib/market-api";

export type SetupTrackState =
  | { status: "loading" }
  | { status: "ready"; data: TrackRecordResponse; loadingMore: boolean }
  | { status: "error"; error: string };

/**
 * The Strict Trend setup log from /api/track-record. Sends the access token when signed in (the
 * server decides the tier), refetches on sign-in/out and every `refreshMs`, and pages back through
 * older setups on request (Premium has the whole archive; Free the last 7 days).
 */
export function useSetupTrack(getAccessToken: () => Promise<string | null>, userId: string | null, refreshMs = 60_000) {
  const [state, setState] = useState<SetupTrackState>({ status: "loading" });
  const lastUserId = useRef(userId);

  const fetchPage = useCallback(
    async (before: string | null, signal?: AbortSignal): Promise<TrackRecordResponse> => {
      const token = await getAccessToken();
      const res = await fetch(`/api/track-record${before ? `?before=${encodeURIComponent(before)}` : ""}`, {
        signal,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const body = (await res.json()) as TrackRecordResponse | ApiError;
      if (!res.ok || "error" in body) throw new Error("error" in body ? body.error : `Track record request failed (HTTP ${res.status}).`);
      return body;
    },
    [getAccessToken],
  );

  useEffect(() => {
    // What a session may see belongs to that session.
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
        const data = await fetchPage(null, own.signal);
        if (!own.signal.aborted) setState({ status: "ready", data, loadingMore: false });
      } catch (err) {
        if (own.signal.aborted) return;
        const error = err instanceof Error ? err.message : "Couldn't load the track record.";
        setState((s) => (s.status === "ready" ? s : { status: "error", error }));
      }
    };
    load();
    const id = window.setInterval(load, refreshMs);
    return () => {
      window.clearInterval(id);
      controller.abort();
    };
  }, [fetchPage, userId, refreshMs]);

  const loadMore = useCallback(async () => {
    if (state.status !== "ready" || !state.data.nextBefore || state.loadingMore) return;
    const current = state.data;
    setState({ status: "ready", data: current, loadingMore: true });
    try {
      const older = await fetchPage(current.nextBefore);
      setState((s) =>
        s.status === "ready" && s.data === current
          ? { status: "ready", loadingMore: false, data: { ...older, signals: [...current.signals, ...older.signals] } }
          : s,
      );
    } catch {
      setState((s) => (s.status === "ready" ? { ...s, loadingMore: false } : s));
    }
  }, [state, fetchPage]);

  return { state, loadMore };
}
