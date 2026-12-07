/**
 * The `dataSource` object every market-data API response carries (quote, candles, signal): where the
 * prices come from and how fresh they are. Pure; shared by the server and the dashboard.
 */
import type { ChartTimeframe } from "./candles";

export interface DataSourceInfo {
  provider: "mt5" | "yahoo";
  /** "spot": the broker's live XAUUSD. "futures_fallback": COMEX gold futures (GC=F), the delayed backup. */
  instrumentType: "spot" | "futures_fallback";
  symbol: string;
  /** Live ask - bid in dollars (null: not known, e.g. on the futures backup). */
  spread: number | null;
  /** Milliseconds since the last tick / quote (null: unknown). */
  tickAgeMs: number | null;
  isDelayed: boolean;
  /** UTC ISO: when this response was assembled. */
  updatedAt: string;
}

const age = (at: string | null | undefined, now: Date): number | null => {
  const t = at ? Date.parse(at) : NaN;
  return Number.isFinite(t) ? Math.max(0, now.getTime() - t) : null;
};

/** Live MT5 broker data: spot, not delayed. */
export function mt5Source(o: { symbol: string; spread?: number | null; tickTime?: string | null; now?: Date }): DataSourceInfo {
  const now = o.now ?? new Date();
  const spread = o.spread !== undefined && o.spread !== null && Number.isFinite(o.spread) && o.spread >= 0 ? o.spread : null;
  return { provider: "mt5", instrumentType: "spot", symbol: o.symbol, spread, tickAgeMs: age(o.tickTime, now), isDelayed: false, updatedAt: now.toISOString() };
}

/** Yahoo Finance GC=F backup: futures, about 10 minutes delayed, no spread. */
export function yahooSource(o: { symbol?: string; asOf?: string | null; now?: Date } = {}): DataSourceInfo {
  const now = o.now ?? new Date();
  return { provider: "yahoo", instrumentType: "futures_fallback", symbol: o.symbol ?? "GC=F", spread: null, tickAgeMs: age(o.asOf, now), isDelayed: true, updatedAt: now.toISOString() };
}

const ALIASES: Record<string, ChartTimeframe> = {
  "1m": "1m", m1: "1m",
  "5m": "5m", m5: "5m",
  "15m": "15m", m15: "15m",
  "30m": "30m", m30: "30m",
  "1h": "1H", h1: "1H", "60m": "1H",
  "4h": "4H", h4: "4H",
  "1d": "1D", d1: "1D", d: "1D",
  "1w": "1W", w1: "1W", w: "1W",
};

/**
 * Every spelling of the eight timeframes: 1m/5m/15m/30m/1h/4h/1D/1W in any case, and the MT5 names
 * (M1 ... W1). "1M" means one minute, as on the bridge (there is no monthly chart). Unknown: null.
 */
export function parseTimeframe(v: string | null | undefined): ChartTimeframe | null {
  if (typeof v !== "string") return null;
  return ALIASES[v.trim().toLowerCase()] ?? null;
}

/** What the dashboard badge shows (pure, so it is tested without a browser). */
export interface DataSourceBadgeView {
  tone: "live" | "fallback";
  /** Fixed headline: live MT5 spot, or the delayed futures fallback. Delayed futures are never labelled live. */
  label: string;
  symbol: string;
  spread: number | null;
  tickAgeMs: number | null;
  /** True when a live tick is older than STALE_TICK_MS: still MT5, but the badge says so. */
  stale: boolean;
}

export const STALE_TICK_MS = 15_000;

export function describeDataSource(ds: DataSourceInfo): DataSourceBadgeView {
  const live = ds.provider === "mt5" && ds.instrumentType === "spot" && !ds.isDelayed;
  return {
    tone: live ? "live" : "fallback",
    label: live ? "LIVE MT5 SPOT" : `YAHOO ${ds.symbol} (FUTURES FALLBACK)`,
    symbol: ds.symbol,
    spread: ds.spread,
    tickAgeMs: ds.tickAgeMs,
    stale: live && ds.tickAgeMs !== null && ds.tickAgeMs > STALE_TICK_MS,
  };
}
