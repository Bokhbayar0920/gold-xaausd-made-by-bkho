"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import type { BrokerStatusResponse, TradeErrorResponse } from "@/lib/trading-api";
import { BrokerStatusDialog } from "./BrokerStatusDialog";

type BrokerState =
  | { status: "signed-out" }
  | { status: "loading" }
  | { status: "ready"; data: BrokerStatusResponse }
  | { status: "error"; error: string };

interface TradingContextValue {
  broker: BrokerState;
  refresh: () => Promise<void>;
  openBrokerSettings: () => void;
  /** Authenticated JSON request to our API; returns the body or an error message. */
  call: <T>(path: string, init: RequestInit) => Promise<{ data: T } | { error: string; code: string }>;
}

const TradingContext = createContext<TradingContextValue | null>(null);

export function useTrading(): TradingContextValue {
  const ctx = useContext(TradingContext);
  if (!ctx) throw new Error("useTrading must be used inside <TradingProvider>.");
  return ctx;
}

/** State of the local MT5 bridge for the signed-in user, plus the Broker status dialog. */
export function TradingProvider({ children }: { children: React.ReactNode }) {
  const { status: authStatus, userId, getAccessToken } = useAuth();
  const [broker, setBroker] = useState<BrokerState>({ status: "signed-out" });
  const [open, setOpen] = useState(false);

  const call = useCallback(
    async <T,>(path: string, init: RequestInit): Promise<{ data: T } | { error: string; code: string }> => {
      const token = await getAccessToken();
      if (!token) return { error: "Sign in first.", code: "SIGN_IN" };
      try {
        const res = await fetch(path, {
          ...init,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
        });
        const body = (await res.json().catch(() => ({}))) as T | TradeErrorResponse;
        if (!res.ok || (body && typeof body === "object" && "error" in body)) {
          const e = body as Partial<TradeErrorResponse>;
          return { error: e.error ?? `Request failed (HTTP ${res.status}).`, code: e.code ?? "HTTP" };
        }
        return { data: body as T };
      } catch {
        return { error: "Couldn't reach the server. Check your connection.", code: "NETWORK" };
      }
    },
    [getAccessToken],
  );

  const refresh = useCallback(async () => {
    const res = await call<BrokerStatusResponse>("/api/broker", { method: "GET" });
    setBroker("data" in res ? { status: "ready", data: res.data } : { status: "error", error: res.error });
  }, [call]);

  useEffect(() => {
    if (authStatus !== "signed-in") {
      setBroker({ status: "signed-out" });
      setOpen(false);
      return;
    }
    setBroker({ status: "loading" });
    refresh();
  }, [authStatus, userId, refresh]);

  // While an allowed user's bridge or terminal isn't ready, check back every 15 seconds.
  const waiting = broker.status === "ready" && broker.data.allowed && broker.data.configured && !broker.data.ready;
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(id);
  }, [waiting, refresh]);

  const value: TradingContextValue = { broker, refresh, openBrokerSettings: () => setOpen(true), call };

  return (
    <TradingContext.Provider value={value}>
      {children}
      {open && <BrokerStatusDialog onClose={() => setOpen(false)} />}
    </TradingContext.Provider>
  );
}
