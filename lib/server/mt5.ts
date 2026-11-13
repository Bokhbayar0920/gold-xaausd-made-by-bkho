/**
 * Client for the MT5 data bridge (mt5_bridge/main.py): real-time candles and bid/ask from the
 * broker. Server-only: the token never leaves the server.
 *
 *   MT5_BRIDGE_URL    the bridge's address (an https tunnel, e.g. https://name.ngrok-free.app)
 *   MT5_BRIDGE_TOKEN  its BRIDGE_TOKEN
 *   MT5_SYMBOL        the broker's gold symbol (default XAUUSD); the bridge has its own copy
 *
 * When the bridge drops:
 *   - each request is tried 3 times (200 ms, then 600 ms apart); a 4xx answer (wrong token,
 *     unknown symbol) isn't retried;
 *   - after that, the bridge counts as down for 15 s: calls fail at once, so a page falls back to
 *     the backup data (lib/server/market-data.ts withMarketSource) without waiting on timeouts;
 *   - the next call after the 15 s tries again.
 * Answers are cached briefly in memory (per server instance), and concurrent requests for the
 * same thing share one call: the tick for 1 s, candles for 5 s (M1) to 1 min (H4 and up).
 */
import "server-only";
import type { ChartTimeframe } from "../candles";
import type { Candle } from "../types";

const BRIDGE_URL = (process.env.MT5_BRIDGE_URL ?? "").trim().replace(/\/+$/, "");
const BRIDGE_TOKEN = (process.env.MT5_BRIDGE_TOKEN ?? "").trim();
export const MT5_SYMBOL = (process.env.MT5_SYMBOL ?? "XAUUSD").trim() || "XAUUSD";
export const mt5Configured = /^https?:\/\/[^\s]+$/.test(BRIDGE_URL) && BRIDGE_TOKEN.length >= 16;

const TIMEOUT_MS = 4_000;
const ATTEMPTS = 3;
const COOLDOWN_MS = 15_000;
/** A spread outside this (dollars) is a glitch, not a price: the default is used instead. */
const MAX_SPREAD = 5;

export class BridgeError extends Error {
  /** The bridge answered with a refusal (4xx), or isn't set up: retrying won't help. */
  readonly permanent: boolean;

  constructor(message: string, permanent = false) {
    super(message);
    this.name = "BridgeError";
    this.permanent = permanent;
  }
}

let downUntil = 0;
let downReason = "";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T>(path: string): Promise<T> {
  if (!mt5Configured) throw new BridgeError("The MT5 bridge isn't set up (MT5_BRIDGE_URL, MT5_BRIDGE_TOKEN).", true);
  if (Date.now() < downUntil) throw new BridgeError(`The MT5 bridge is unreachable (${downReason}); retrying shortly.`);
  let last: BridgeError = new BridgeError("No answer from the MT5 bridge.");
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(200 * 3 ** (attempt - 1));
    try {
      const res = await fetch(BRIDGE_URL + path, {
        headers: { Authorization: `Bearer ${BRIDGE_TOKEN}`, Accept: "application/json", "ngrok-skip-browser-warning": "1" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => null)) as (T & { detail?: { code?: string; message?: string } }) | null;
      if (res.ok && body) {
        downUntil = 0;
        return body;
      }
      const why = body?.detail?.message ?? `HTTP ${res.status}`;
      last = new BridgeError(`MT5 bridge: ${why}`, res.status >= 400 && res.status < 500 && res.status !== 429);
      if (last.permanent) break;
    } catch (err) {
      last = new BridgeError(`Couldn't reach the MT5 bridge (${err instanceof Error ? err.name : "error"}).`);
    }
  }
  downUntil = Date.now() + COOLDOWN_MS;
  downReason = last.message;
  throw last;
}

/**
 * One POST to a bridge order route (/api/order, /api/breakeven, /api/close). Never retried (a retried
 * order could double up; the bridge also refuses a second order for the same setup) and never cached.
 * `ok` false carries the bridge's code and message, or why it couldn't be reached.
 */
export async function bridgePost(
  path: "/api/order" | "/api/breakeven" | "/api/close",
  body: Record<string, unknown>,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; code: string; message: string }> {
  if (!mt5Configured) return { ok: false, code: "NOT_CONFIGURED", message: "The MT5 bridge isn't set up (MT5_BRIDGE_URL, MT5_BRIDGE_TOKEN)." };
  try {
    const res = await fetch(BRIDGE_URL + path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${BRIDGE_TOKEN}`,
        "X-Bridge-Token": BRIDGE_TOKEN,
        "Content-Type": "application/json",
        Accept: "application/json",
        "ngrok-skip-browser-warning": "1",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => null)) as (Record<string, unknown> & { detail?: { code?: string; message?: string } }) | null;
    if (res.ok && data) return { ok: true, data };
    return { ok: false, code: data?.detail?.code ?? `HTTP_${res.status}`, message: data?.detail?.message ?? `The bridge answered HTTP ${res.status}.` };
  } catch (err) {
    const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return { ok: false, code: timeout ? "TIMEOUT" : "UNREACHABLE", message: timeout ? "The bridge didn't answer within 15 s: check MT5 before trying again." : "Couldn't reach the MT5 bridge." };
  }
}

/** Short-lived memory cache with in-flight sharing. */
function cached<T>(ttlMs: number, load: () => Promise<T>) {
  let value: { at: number; data: T } | null = null;
  let inflight: Promise<T> | null = null;
  return (): Promise<T> => {
    if (value && Date.now() - value.at < ttlMs) return Promise.resolve(value.data);
    inflight ??= load()
      .then((data) => {
        value = { at: Date.now(), data };
        return data;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };
}

export interface BridgeTick {
  symbol: string;
  bid: number;
  ask: number;
  /** ask − bid, dollars; bounded (see liveSpread). */
  spread: number;
  digits: number;
  /** UTC ISO of the tick, or null while the broker's UTC offset is being learned. */
  time: string | null;
  /** Seconds the price hasn't moved, as seen by the bridge: large while the market is closed. */
  quietSeconds: number;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const loadTick = cached(1_000, async (): Promise<BridgeTick> => {
  const t = await call<Record<string, unknown>>("/api/tick");
  if (!num(t.bid) || !num(t.ask) || !(t.bid > 0) || !(t.ask >= t.bid)) throw new BridgeError("MT5 bridge: a malformed tick.");
  return {
    symbol: typeof t.symbol === "string" ? t.symbol : MT5_SYMBOL,
    bid: t.bid,
    ask: t.ask,
    spread: Math.round((t.ask - t.bid) * 100) / 100,
    digits: num(t.digits) ? t.digits : 2,
    time: typeof t.time === "string" ? t.time : null,
    quietSeconds: num(t.quiet_seconds) ? t.quiet_seconds : 0,
  };
});

/** The live bid, ask and spread. */
export const getTick = () => loadTick();

/** The spread to price setups with: the live one, unless it's missing or absurd (then `fallback`). */
export function liveSpread(tick: Pick<BridgeTick, "spread"> | null, fallback: number): number {
  const s = tick?.spread;
  return s !== undefined && Number.isFinite(s) && s > 0 && s <= MAX_SPREAD ? s : fallback;
}

const MT5_TF: Record<ChartTimeframe, string> = {
  "1m": "M1",
  "5m": "M5",
  "15m": "M15",
  "30m": "M30",
  "1H": "H1",
  "4H": "H4",
  "1D": "D1",
  "1W": "W1",
};

/** Bars each timeframe loads: enough for the engines' 200-bar averages plus their 150-bar scan, and the chart. */
export const MT5_BARS: Record<ChartTimeframe, number> = {
  "1m": 1500,
  "5m": 1500,
  "15m": 1000,
  "30m": 1000,
  "1H": 1500,
  "4H": 1000,
  "1D": 600,
  "1W": 300,
};

const CANDLE_TTL_MS: Record<ChartTimeframe, number> = {
  "1m": 5_000,
  "5m": 10_000,
  "15m": 20_000,
  "30m": 20_000,
  "1H": 30_000,
  // At most a minute even for days and weeks: a setup must be seen within the alert window
  // (lib/alerts.ts ALERT_WINDOW_MS) after its bar closes.
  "4H": 60_000,
  "1D": 60_000,
  "1W": 60_000,
};

/** Checked bars, oldest first: finite prices, high ≥ open/close ≥ low, strictly increasing times. */
export function parseBars(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) throw new BridgeError("MT5 bridge: candles missing.");
  const out: Candle[] = [];
  for (const b of raw as Record<string, unknown>[]) {
    const { time, open, high, low, close } = b ?? {};
    if (![time, open, high, low, close].every(num)) continue;
    const t = time as number;
    const [o, h, l, c] = [open, high, low, close] as number[];
    if (!(l > 0 && h >= Math.max(o, c) && l <= Math.min(o, c))) continue;
    if (out.length && t <= out[out.length - 1].time) continue;
    out.push({ time: t, open: o, high: h, low: l, close: c });
  }
  if (out.length === 0) throw new BridgeError("MT5 bridge: no usable candles.");
  return out;
}

const candleLoaders = new Map<ChartTimeframe, () => Promise<Candle[]>>();

/** The last bars of a timeframe (the last one still forming), UTC seconds. */
export function getCandles(tf: ChartTimeframe): Promise<Candle[]> {
  let load = candleLoaders.get(tf);
  if (!load) {
    load = cached(CANDLE_TTL_MS[tf], async () => {
      const body = await call<{ candles?: unknown }>(`/api/candles?tf=${MT5_TF[tf]}&count=${MT5_BARS[tf]}`);
      return parseBars(body.candles);
    });
    candleLoaders.set(tf, load);
  }
  return load();
}

/** How long candles of a timeframe are reused: also the CDN cache time of /api/candles for MT5 data. */
export const candleTtlSeconds = (tf: ChartTimeframe) => Math.max(1, Math.round(CANDLE_TTL_MS[tf] / 1000));
