/**
 * Finnhub trade WebSocket (live price only; chart history and macro come
 * from Yahoo Finance via our own /api routes).
 * Docs: https://finnhub.io/docs/api/websocket-trades
 *
 * The key is a NEXT_PUBLIC_ variable because the browser opens the
 * WebSocket itself and Finnhub only accepts the token in the URL. That
 * means the key is visible to anyone who loads the page. Phase 4 moves
 * the socket behind our own server.
 */

// Referenced literally so Next.js can inline it into the client bundle.
export const FINNHUB_API_KEY = process.env.NEXT_PUBLIC_FINNHUB_API_KEY ?? "";

/**
 * The Gold Desk price relay (relay/), e.g. wss://gold-desk-relay.<account>.workers.dev/stream.
 * When set, browsers connect here instead of to Finnhub: the relay holds the single Finnhub
 * connection the free plan allows, and the API key stays on the server. When empty, browsers
 * fall back to connecting to Finnhub directly with NEXT_PUBLIC_FINNHUB_API_KEY.
 */
export const PRICE_RELAY_URL = process.env.NEXT_PUBLIC_PRICE_RELAY_URL ?? "";

/** Messages the relay sends (see relay/src/index.ts). Trades are [UNIX ms, price]. */
export type RelayMessage =
  | { type: "snapshot"; trades: [number, number][] }
  | { type: "trades"; trades: [number, number][] }
  | { type: "status"; upstream: "connecting" | "connected" | "down" | "error"; message?: string }
  | { type: "hb"; at: number };

/** Spot gold as quoted by OANDA. Listed by GET /forex/symbol?exchange=oanda. */
export const GOLD_SYMBOL = "OANDA:XAU_USD";

const WS_BASE = "wss://ws.finnhub.io";

export const finnhubSocketUrl = () => `${WS_BASE}?token=${encodeURIComponent(FINNHUB_API_KEY)}`;

export interface FinnhubTrade {
  /** Symbol, e.g. "OANDA:XAU_USD" */
  s: string;
  /** Last price */
  p: number;
  /** UNIX milliseconds */
  t: number;
  /** Volume (forex feeds usually send 0) */
  v: number;
}

/** Messages Finnhub sends on wss://ws.finnhub.io */
export type FinnhubMessage =
  | { type: "trade"; data: FinnhubTrade[] }
  | { type: "ping" }
  | { type: "error"; msg: string };

export const subscribeMessage = (symbol: string) => JSON.stringify({ type: "subscribe", symbol });
export const unsubscribeMessage = (symbol: string) => JSON.stringify({ type: "unsubscribe", symbol });
