"use client";

/**
 * The broker's live gold price from /api/quote (the MT5 data bridge), read every second while
 * the page is visible. Shaped like the streaming feed (hooks/useLivePrice.ts), so the dashboard
 * shows either: this one while it answers, the streaming feed as the backup.
 *
 *   state "pending"  no answer yet (the dashboard waits before opening the backup feed)
 *   state "up"       a quote arrived within the last 10 seconds
 *   state "down"     the bridge isn't set up (at once), or 3 reads in a row failed
 *
 * The price is the bid, like the broker's charts (the candles are bid bars too); ask and spread
 * come with it.
 */
import { useEffect, useRef, useState } from "react";
import type { QuoteResponse } from "@/lib/market-api";
import type { LivePriceFeed } from "./useLivePrice";

// Once a second: the server keeps a 100 ms copy of the bridge tick (lib/server/live-quote.ts), so faster
// browser polling would only add load (and the quote rate limit is 150 a minute per client).
const POLL_MS = 1_000;
const STALE_MS = 10_000;
const DOWN_AFTER_FAILURES = 3;
const BUFFER_MS = 30 * 60_000;

export interface BrokerQuote extends LivePriceFeed {
  state: "pending" | "up" | "down";
  ask: number | null;
  spread: number | null;
  symbol: string | null;
  /** Seconds the price hasn't moved (bridge-side): large while the market is closed. */
  quietSeconds: number | null;
}

export function useBrokerQuote(): BrokerQuote {
  const bufferRef = useRef<{ t: number; p: number }[]>([]);
  const priceAtRef = useRef((ms: number, toleranceMs = 30_000): number | null => {
    let best: { t: number; p: number } | null = null;
    for (const s of bufferRef.current) if (!best || Math.abs(s.t - ms) < Math.abs(best.t - ms)) best = s;
    return best && Math.abs(best.t - ms) <= toleranceMs ? best.p : null;
  });
  const [q, setQ] = useState<Omit<BrokerQuote, "priceAt">>({
    state: "pending",
    price: null,
    previous: null,
    time: null,
    tick: 0,
    status: "connecting",
    ask: null,
    spread: null,
    symbol: null,
    quietSeconds: null,
  });

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let failures = 0;
    let lastOk = 0;

    const schedule = () => {
      window.clearTimeout(timer);
      if (!disposed && document.visibilityState === "visible") timer = window.setTimeout(read, POLL_MS);
    };

    const read = async () => {
      try {
        const res = await fetch("/api/quote", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as (QuoteResponse | { source: null; error?: string }) | null;
        if (disposed) return;
        if (res.ok && body?.source === "mt5") {
          failures = 0;
          lastOk = Date.now();
          const at = body.time ? Date.parse(body.time) : Date.now();
          bufferRef.current.push({ t: at, p: body.bid });
          const cutoff = Date.now() - BUFFER_MS;
          while (bufferRef.current.length && bufferRef.current[0].t < cutoff) bufferRef.current.shift();
          setQ((prev) => ({
            state: "up",
            price: body.bid,
            previous: prev.price ?? body.bid,
            time: at,
            // A new tick number only when the price moved: the ticker flashes on real changes.
            tick: prev.price === body.bid ? prev.tick : prev.tick + 1,
            status: "live",
            ask: body.ask,
            spread: body.spread,
            symbol: body.symbol,
            quietSeconds: body.quietSeconds,
          }));
        } else {
          // 503 "not set up": down at once. Unreachable: after a few tries.
          failures = res.status === 503 && body && "error" in body && /isn't set up/.test(body.error ?? "") ? DOWN_AFTER_FAILURES : failures + 1;
          markFailure();
        }
      } catch {
        if (disposed) return;
        failures++;
        markFailure();
      }
      schedule();
    };

    const markFailure = () => {
      if (failures >= DOWN_AFTER_FAILURES || (lastOk && Date.now() - lastOk > STALE_MS)) {
        setQ((prev) => (prev.state === "down" ? prev : { ...prev, state: "down", status: "reconnecting" }));
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        window.clearTimeout(timer);
        read();
      }
    };
    read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return { ...q, priceAt: priceAtRef.current };
}
