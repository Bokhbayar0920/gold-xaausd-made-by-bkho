"use client";

import { useEffect, useRef, useState } from "react";
import {
  FINNHUB_API_KEY,
  GOLD_SYMBOL,
  PRICE_RELAY_URL,
  finnhubSocketUrl,
  subscribeMessage,
  unsubscribeMessage,
  type FinnhubMessage,
  type RelayMessage,
} from "@/lib/finnhub";

export type FeedStatus =
  | "no-key" // neither a relay URL nor a Finnhub key is configured
  | "connecting" // first connection attempt in progress
  | "waiting" // connected, no new trade received yet (e.g. market closed)
  | "live" // trades arriving
  | "reconnecting" // disconnected for longer than the grace period; retrying with backoff
  | "error"; // Finnhub (or the relay) reported an error

export interface LivePrice {
  /** Last traded price, or null until the first trade arrives. */
  price: number | null;
  previous: number | null;
  /** Trade time in UNIX ms. */
  time: number | null;
  /** Increments on every live update; used as a React key to replay the tick flash. 0 = no live trade yet. */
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
  /**
   * False: don't connect (and close an open socket). The dashboard turns this feed off while
   * the broker's MT5 price (hooks/useBrokerQuote.ts) is live: it's the backup.
   */
  enabled?: boolean;
}

/** How much trade history to keep for time-matched lookups. */
const BUFFER_MS = 30 * 60_000;

/** A drop shorter than this is never shown: most reconnect within a second or two. */
export const WARN_AFTER_MS = 5_000;
/** A connection must stay up this long before the backoff resets. */
const STABLE_AFTER_MS = 30_000;
/** A background tab gives up its socket after this long. */
const HIDDEN_RELEASE_MS = 60_000;
/** The relay sends a heartbeat every 30 s; this long without any message means the socket is dead. */
const RELAY_SILENCE_MS = 75_000;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

/**
 * Delay before reconnect attempt `attempt` (0-based): exponential, capped at
 * 30 s, with "equal jitter" (a random point in the upper half of the step),
 * so tabs or devices that drop together don't retry in lock-step.
 * Attempt 0 waits 0.5–1 s, then 1–2 s, 2–4 s, 4–8 s … 15–30 s.
 */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const cap = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
  return Math.round(cap / 2 + random() * (cap / 2));
}

/** "relay": our Cloudflare relay (preferred). "direct": Finnhub itself, one connection per key. */
const TRANSPORT: "relay" | "direct" | null = PRICE_RELAY_URL ? "relay" : FINNHUB_API_KEY ? "direct" : null;

export interface LivePriceFeed extends LivePrice {
  /**
   * Price of the trade nearest `ms` (UNIX ms), if one landed within
   * `toleranceMs`. Lets callers compare against a delayed quote at the
   * same moment rather than against the latest price.
   */
  priceAt: (ms: number, toleranceMs?: number) => number | null;
}

/**
 * Live gold trades, through the price relay (NEXT_PUBLIC_PRICE_RELAY_URL)
 * or, without one, straight from Finnhub's WebSocket.
 *
 * Staying connected:
 *   - Reconnects with jittered exponential backoff. The backoff resets only
 *     once a connection has lasted 30 s, so a server that accepts and then
 *     drops at once is backed off instead of retried every second.
 *   - The "reconnecting" status appears only after 5 s of continuous
 *     disconnection. Quick drops never reach the UI. Through the relay,
 *     "disconnected" also covers the relay losing Finnhub.
 *   - Retries at once when the tab becomes visible or the network returns,
 *     and doesn't retry while the browser is offline.
 *   - A tab hidden for 60 s closes its socket and reopens it on return. Through
 *     the relay, the reconnect brings 30 minutes of history with it.
 *   - Through the relay, a socket that goes silent for 75 s (heartbeats are
 *     every 30 s) is treated as dead and replaced.
 */
export function useLivePrice(symbol: string = GOLD_SYMBOL, { flushMs = 250, enabled = true }: Options = {}): LivePriceFeed {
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
    status: TRANSPORT ? "connecting" : "no-key",
  }));

  useEffect(() => {
    if (!TRANSPORT || !enabled) return;
    const relay = TRANSPORT === "relay";

    let ws: WebSocket | null = null;
    let disposed = false;
    /** True while a hidden tab has released its socket on purpose. */
    let released = false;
    let attempt = 0;
    let lastMessageAt = 0;
    let retryTimer: number | undefined;
    let warnTimer: number | undefined;
    let stableTimer: number | undefined;
    let hiddenTimer: number | undefined;
    let flushTimer: number | undefined;
    let pending: { price: number; time: number } | null = null;

    const flush = () => {
      flushTimer = undefined;
      if (!pending) return;
      const { price, time } = pending;
      pending = null;
      setState((s) => ({ price, previous: s.price ?? price, time, tick: s.tick + 1, status: "live" }));
    };

    /** Add trades to the lookup buffer, skipping any already held (a snapshot can overlap). */
    const remember = (trades: [number, number][]) => {
      const buffer = bufferRef.current;
      for (const [t, p] of trades) {
        if (!Number.isFinite(t) || !Number.isFinite(p)) continue;
        if (buffer.length > 0 && t <= buffer[buffer.length - 1].t) continue;
        buffer.push({ t, p });
      }
      const newest = buffer[buffer.length - 1]?.t;
      while (newest !== undefined && buffer.length > 0 && buffer[0].t < newest - BUFFER_MS) buffer.shift();
    };

    /** Live trades: shown with the tick flash, at most once per flush window. */
    const onTrades = (trades: [number, number][]) => {
      remember(trades);
      for (const [t, p] of trades) {
        if (!Number.isFinite(t) || !Number.isFinite(p)) continue;
        if (!pending || t >= pending.time) pending = { price: p, time: t };
      }
      if (pending && flushTimer === undefined) flushTimer = window.setTimeout(flush, flushMs);
    };

    /**
     * Relay snapshot: recent history. Sets the price without a flash or a "live" status,
     * because over a weekend the newest entry is Friday's close.
     */
    const onSnapshot = (trades: [number, number][]) => {
      remember(trades);
      const last = trades[trades.length - 1];
      if (!last) return;
      setState((s) => (s.time !== null && s.time >= last[0] ? s : { ...s, price: last[1], previous: s.price ?? last[1], time: last[0] }));
    };

    /** Start the grace period; the warning shows only if it runs out before the feed is back. */
    const feedDown = () => {
      if (warnTimer !== undefined) return;
      warnTimer = window.setTimeout(() => {
        warnTimer = undefined;
        setState((s) => ({ ...s, status: s.status === "error" ? "error" : "reconnecting" }));
      }, WARN_AFTER_MS);
    };
    const feedUp = () => {
      window.clearTimeout(warnTimer);
      warnTimer = undefined;
      setState((s) => ({ ...s, status: s.tick === 0 ? "waiting" : "live", message: undefined }));
    };
    const feedError = (message: string) => {
      window.clearTimeout(warnTimer);
      warnTimer = undefined;
      setState((s) => ({ ...s, status: "error", message }));
    };

    const scheduleRetry = () => {
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
      // Offline: retrying can't work. The "online" listener reconnects.
      if (!navigator.onLine) return;
      retryTimer = window.setTimeout(connect, backoffDelay(attempt++));
    };

    const busy = () => ws !== null && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN);

    /** The socket is gone (closed, or abandoned as dead): warn after the grace period and retry. */
    const onLost = (socket: WebSocket) => {
      if (ws !== socket) return;
      ws = null;
      window.clearTimeout(stableTimer);
      if (disposed || released) return;
      feedDown();
      scheduleRetry();
    };

    /** Close without waiting for the closing handshake, which a dead socket never completes. */
    const abandon = (socket: WebSocket) => {
      socket.onclose = socket.onmessage = socket.onopen = socket.onerror = null;
      try {
        if (!relay && socket.readyState === WebSocket.OPEN) socket.send(unsubscribeMessage(symbol));
        socket.close();
      } catch {
        // Already closed.
      }
      onLost(socket);
    };

    function connect() {
      retryTimer = undefined;
      if (disposed || released || busy()) return;
      const socket = new WebSocket(relay ? PRICE_RELAY_URL : finnhubSocketUrl());
      ws = socket;

      socket.onopen = () => {
        lastMessageAt = Date.now();
        // Only a connection that lasts resets the backoff.
        window.clearTimeout(stableTimer);
        stableTimer = window.setTimeout(() => (attempt = 0), STABLE_AFTER_MS);
        if (relay) return; // The relay says right away whether it has Finnhub (a "status" frame).
        socket.send(subscribeMessage(symbol));
        feedUp();
      };

      socket.onmessage = (event: MessageEvent<string>) => {
        lastMessageAt = Date.now();
        let msg: FinnhubMessage | RelayMessage;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        switch (msg.type) {
          case "trade": // Finnhub direct
            onTrades(msg.data.filter((trade) => trade.s === symbol).map((trade) => [trade.t, trade.p]));
            break;
          case "trades": // relay
            onTrades(msg.trades);
            break;
          case "snapshot":
            onSnapshot(msg.trades);
            break;
          case "status":
            if (msg.upstream === "connected") feedUp();
            else if (msg.upstream === "error") feedError(msg.message ?? "relay error");
            else feedDown();
            break;
          case "error": // Finnhub direct
            feedError(msg.msg);
            break;
          // "ping" (Finnhub) and "hb" (relay) are keep-alives: receiving them is the point.
        }
      };

      // onerror is always followed by onclose, which owns the retry.
      socket.onclose = () => onLost(socket);
    }

    /** Something changed for the better (tab visible, network back): try now, from a fresh backoff. */
    const reconnectNow = () => {
      if (disposed || released || busy()) return;
      window.clearTimeout(retryTimer);
      attempt = 0;
      connect();
    };

    const release = () => {
      hiddenTimer = undefined;
      released = true;
      window.clearTimeout(retryTimer);
      window.clearTimeout(warnTimer);
      warnTimer = undefined;
      if (ws) abandon(ws);
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (hiddenTimer === undefined) hiddenTimer = window.setTimeout(release, HIDDEN_RELEASE_MS);
        return;
      }
      window.clearTimeout(hiddenTimer);
      hiddenTimer = undefined;
      released = false;
      reconnectNow();
    };

    // Relay only: replace a socket that went quiet (the relay always sends heartbeats).
    // Direct Finnhub pings aren't regular enough to rely on.
    const watchdog = relay
      ? window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN && Date.now() - lastMessageAt > RELAY_SILENCE_MS) abandon(ws);
        }, 15_000)
      : undefined;

    window.addEventListener("online", reconnectNow);
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "hidden") onVisibility();

    // Deferred one task so React Strict Mode's mount/unmount/mount in dev
    // opens a single socket.
    const startTimer = window.setTimeout(connect, 0);

    return () => {
      disposed = true;
      window.removeEventListener("online", reconnectNow);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(watchdog);
      for (const timer of [startTimer, retryTimer, warnTimer, stableTimer, hiddenTimer, flushTimer]) {
        window.clearTimeout(timer);
      }
      if (ws) {
        if (!relay && ws.readyState === WebSocket.OPEN) ws.send(unsubscribeMessage(symbol));
        ws.close();
      }
    };
  }, [symbol, flushMs, enabled]);

  return { ...state, priceAt: priceAtRef.current };
}
