"use client";

import { useEffect, useRef, useState } from "react";
import {
  FINNHUB_API_KEY,
  GOLD_SYMBOL,
  finnhubSocketUrl,
  subscribeMessage,
  unsubscribeMessage,
  type FinnhubMessage,
} from "@/lib/finnhub";

export type FeedStatus =
  | "no-key" // NEXT_PUBLIC_FINNHUB_API_KEY isn't set
  | "connecting" // first connection attempt in progress
  | "waiting" // connected and subscribed, no trade received yet
  | "live" // trades arriving
  | "reconnecting" // socket dropped; retrying with backoff
  | "error"; // Finnhub sent an error message

export interface LivePrice {
  /** Last traded price, or null until the first trade arrives. */
  price: number | null;
  previous: number | null;
  /** Trade time in UNIX ms. */
  time: number | null;
  /** Increments on every UI update; used as a React key to replay the tick flash. */
  tick: number;
  status: FeedStatus;
  message?: string;
}

interface Options {
  /**
   * Gold can tick many times a second. Trades are coalesced and pushed to
   * React at most once per window, always with the latest price.
   */
  flushMs?: number;
}

/** How much trade history to keep for time-matched lookups. */
const BUFFER_MS = 30 * 60_000;

export interface LivePriceFeed extends LivePrice {
  /**
   * Price of the trade nearest `ms` (UNIX ms), if one landed within
   * `toleranceMs`. Lets callers compare against a delayed quote at the
   * same moment rather than against the latest price.
   */
  priceAt: (ms: number, toleranceMs?: number) => number | null;
}

/**
 * Streams trades for one symbol from Finnhub's WebSocket. Reconnects with
 * exponential backoff (1s, 2s, 4s ... 30s) and unsubscribes on unmount.
 */
export function useLivePrice(symbol: string = GOLD_SYMBOL, { flushMs = 250 }: Options = {}): LivePriceFeed {
  /** Every trade from the last 30 minutes, oldest first. */
  const bufferRef = useRef<{ t: number; p: number }[]>([]);
  const priceAtRef = useRef((ms: number, toleranceMs = 30_000): number | null => {
    let best: { t: number; p: number } | null = null;
    for (const trade of bufferRef.current) {
      if (!best || Math.abs(trade.t - ms) < Math.abs(best.t - ms)) best = trade;
    }
    return best && Math.abs(best.t - ms) <= toleranceMs ? best.p : null;
  });

  const [state, setState] = useState<LivePrice>(() => ({
    price: null,
    previous: null,
    time: null,
    tick: 0,
    status: FINNHUB_API_KEY ? "connecting" : "no-key",
  }));

  useEffect(() => {
    if (!FINNHUB_API_KEY) return;

    let ws: WebSocket | null = null;
    let disposed = false;
    let attempt = 0;
    let retryTimer: number | undefined;
    let flushTimer: number | undefined;
    let pending: { price: number; time: number } | null = null;

    const flush = () => {
      flushTimer = undefined;
      if (!pending) return;
      const { price, time } = pending;
      pending = null;
      setState((s) => ({ price, previous: s.price ?? price, time, tick: s.tick + 1, status: "live" }));
    };

    const connect = () => {
      const socket = new WebSocket(finnhubSocketUrl());
      ws = socket;

      socket.onopen = () => {
        attempt = 0;
        socket.send(subscribeMessage(symbol));
        setState((s) => ({ ...s, status: s.price === null ? "waiting" : "live", message: undefined }));
      };

      socket.onmessage = (event: MessageEvent<string>) => {
        let msg: FinnhubMessage;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === "trade") {
          for (const trade of msg.data) {
            if (trade.s !== symbol || !Number.isFinite(trade.p)) continue;
            if (!pending || trade.t >= pending.time) pending = { price: trade.p, time: trade.t };
            const buffer = bufferRef.current;
            buffer.push({ t: trade.t, p: trade.p });
            while (buffer.length > 0 && buffer[0].t < trade.t - BUFFER_MS) buffer.shift();
          }
          if (pending && flushTimer === undefined) flushTimer = window.setTimeout(flush, flushMs);
        } else if (msg.type === "error") {
          setState((s) => ({ ...s, status: "error", message: msg.msg }));
        }
        // "ping" messages are keep-alives; nothing to do.
      };

      // onerror is always followed by onclose, which owns the retry.
      socket.onclose = () => {
        if (disposed) return;
        const delay = Math.min(30_000, 1000 * 2 ** attempt++);
        setState((s) => ({ ...s, status: s.status === "error" ? "error" : "reconnecting" }));
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    // Deferred one task so React Strict Mode's mount/unmount/mount in dev
    // opens a single socket. Finnhub allows one connection per key.
    const startTimer = window.setTimeout(connect, 0);

    return () => {
      disposed = true;
      window.clearTimeout(startTimer);
      window.clearTimeout(retryTimer);
      window.clearTimeout(flushTimer);
      if (ws) {
        if (ws.readyState === WebSocket.OPEN) ws.send(unsubscribeMessage(symbol));
        ws.close();
      }
    };
  }, [symbol, flushMs]);

  return { ...state, priceAt: priceAtRef.current };
}
