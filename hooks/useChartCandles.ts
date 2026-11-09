"use client";

import { useEffect, useState } from "react";
import type { ChartTimeframe } from "@/lib/candles";
import type { ApiError, CandlesResponse } from "@/lib/market-api";
import type { Candle } from "@/lib/types";

export type ChartCandlesState =
  | { status: "loading"; candles: Candle[] }
  | { status: "ready"; candles: Candle[] }
  | { status: "error"; candles: Candle[]; error: string };

const IDLE: ChartCandlesState = { status: "loading", candles: [] };

const sameBars = (a: Candle[], b: Candle[]) => {
  if (a.length !== b.length) return false;
  const x = a[a.length - 1];
  const y = b[b.length - 1];
  return !x || !y || (x.time === y.time && x.open === y.open && x.high === y.high && x.low === y.low && x.close === y.close);
};

/**
 * History for the chart's selected timeframe (/api/candles?tf=…), refreshed
 * every minute for intraday bars and every 5 minutes for 4H and longer.
 * 1H isn't fetched here: the dashboard already loads it (useCandles) and
 * passes it in, so `tf === "1H"` returns an idle state.
 *
 * Each timeframe's last good answer is kept, so switching back is instant,
 * and a failed refresh keeps the candles already on screen.
 */
export function useChartCandles(tf: ChartTimeframe): ChartCandlesState {
  const [byTf, setByTf] = useState<Partial<Record<ChartTimeframe, ChartCandlesState>>>({});

  useEffect(() => {
    if (tf === "1H") return;
    const controller = new AbortController();
    const short = tf === "1m" || tf === "5m" || tf === "15m" || tf === "30m";

    const load = async () => {
      try {
        const res = await fetch(`/api/candles?tf=${encodeURIComponent(tf)}`, { signal: controller.signal });
        const body = (await res.json()) as CandlesResponse | ApiError;
        if (!res.ok || "error" in body) throw new Error("error" in body ? body.error : `Candles request failed (HTTP ${res.status}).`);
        setByTf((all) => {
          const prev = all[tf];
          // Unchanged bars: keep the old object so the chart doesn't redraw.
          if (prev?.status === "ready" && sameBars(prev.candles, body.candles)) return all;
          return { ...all, [tf]: { status: "ready", candles: body.candles } };
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        const error = err instanceof Error ? err.message : "Couldn't load chart history.";
        // A failed refresh keeps the candles already on screen.
        setByTf((all) => (all[tf]?.status === "ready" ? all : { ...all, [tf]: { status: "error", candles: [], error } }));
      }
    };

    load();
    const id = window.setInterval(load, short ? 60_000 : 300_000);
    return () => {
      window.clearInterval(id);
      controller.abort();
    };
  }, [tf]);

  return tf === "1H" ? IDLE : (byTf[tf] ?? IDLE);
}
