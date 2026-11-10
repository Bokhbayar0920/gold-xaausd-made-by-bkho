/**
 * Client for the local MT5 bridge (python_bridge/main.py). Server-only: the
 * bridge token must never reach a browser.
 *
 * The bridge listens on 127.0.0.1:8000 and talks to the MetaTrader 5
 * terminal on the owner's PC. Locally MT5_BRIDGE_URL is that address; on
 * Vercel it's the HTTPS address of a tunnel to it (ngrok or Cloudflare
 * Tunnel, see python_bridge/README.md). Every request carries the token as
 * "Authorization: Bearer" (and as X-Bridge-Token, for bridges older than that).
 */
import "server-only";
import type { SymbolSpec } from "../trading/order-plan";

const BASE = (process.env.MT5_BRIDGE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
const TOKEN = process.env.MT5_BRIDGE_TOKEN ?? "";

/** The bridge is on this machine (local development). */
const IS_LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE);
/** Running on Vercel, where 127.0.0.1 is the serverless function itself, not the owner's PC. */
const ON_VERCEL = !!process.env.VERCEL;

export const isBridgeConfigured = TOKEN !== "";

/** A failure with a message the user can act on. */
export class BridgeError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 502) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    this.status = status;
  }
}

const NOT_RUNNING = IS_LOCAL
  ? "The MT5 bridge isn't running. Start it with: python python_bridge/main.py"
  : "Can't reach the MT5 bridge. Check that your PC is on, MetaTrader 5 and the bridge are running, and the tunnel is connected.";

/**
 * ngrok errors that mean the request stopped at the tunnel: ERR_NGROK_3200 (the tunnel
 * is offline) and ERR_NGROK_8012 (the tunnel is up but the bridge isn't listening).
 * Cloudflare Tunnel reports a down tunnel as HTTP 530.
 */
const TUNNEL_UNREACHABLE = new Set(["ERR_NGROK_3200", "ERR_NGROK_8012"]);

/** A setup mistake that makes every call pointless (or unsafe), or null. */
function configProblem(): BridgeError | null {
  if (!TOKEN) return new BridgeError("NOT_CONFIGURED", "Trading isn't set up: MT5_BRIDGE_TOKEN is missing.", 503);
  if (IS_LOCAL && ON_VERCEL) {
    return new BridgeError(
      "NOT_CONFIGURED",
      "MT5_BRIDGE_URL still points at 127.0.0.1. On Vercel it must be your tunnel's https:// address.",
      503,
    );
  }
  // The token would cross the internet unencrypted.
  if (!IS_LOCAL && !BASE.startsWith("https://")) {
    return new BridgeError("NOT_CONFIGURED", "MT5_BRIDGE_URL must start with https:// when the bridge isn't on this machine.", 503);
  }
  return null;
}

async function call<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const problem = configProblem();
  if (problem) throw problem;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TOKEN}`,
        "X-Bridge-Token": TOKEN,
        // ngrok's free plan can answer with an HTML warning page instead of forwarding; this skips it.
        "ngrok-skip-browser-warning": "1",
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
      cache: "no-store",
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw timedOut
      ? new BridgeError("BRIDGE_TIMEOUT", "The MT5 bridge didn't answer in time.", 504)
      : new BridgeError("BRIDGE_DOWN", NOT_RUNNING, 503);
  }
  // The tunnel answered for a bridge it couldn't reach, so the request never arrived and
  // nothing was sent. These must not become BRIDGE_ERROR, which /api/trade treats as an
  // order whose outcome is unknown. Ambiguous proxy errors (a plain 502) stay BRIDGE_ERROR.
  if (TUNNEL_UNREACHABLE.has(res.headers.get("ngrok-error-code") ?? "") || (!IS_LOCAL && res.status === 530)) {
    throw new BridgeError("BRIDGE_DOWN", NOT_RUNNING, 503);
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    if (res.status === 401) throw new BridgeError("BRIDGE_AUTH", "The bridge rejected our token: MT5_BRIDGE_TOKEN must equal BRIDGE_TOKEN.", 502);
    // Bridge errors look like { detail: { code, message } }; schema errors like { detail: [...] }.
    const detail = (body as { detail?: unknown } | null)?.detail;
    if (detail && typeof detail === "object" && !Array.isArray(detail) && "message" in detail) {
      const d = detail as { code?: string; message: string };
      throw new BridgeError(d.code ?? "BRIDGE_REFUSED", d.message, res.status >= 500 ? 502 : 409);
    }
    // FastAPI schema errors: a list of { loc, msg }. Rejected before anything reached MT5.
    if (Array.isArray(detail) && res.status === 422) {
      const first = detail[0] as { loc?: unknown[]; msg?: string } | undefined;
      const field = first?.loc?.filter((x) => x !== "body").join(".") ?? "request";
      throw new BridgeError("BRIDGE_INPUT", `The MT5 bridge rejected the ${field}: ${first?.msg ?? "invalid value"}.`, 409);
    }
    // Anything else (bridge crash, 500): the outcome of a send can't be assumed.
    throw new BridgeError("BRIDGE_ERROR", `The MT5 bridge failed (HTTP ${res.status}).`, 502);
  }
  return body as T;
}

export interface BridgeStatus {
  connected: boolean;
  message: string;
  trading_enabled?: boolean;
  account?: {
    login: number;
    server: string;
    currency: string;
    balance: number;
    equity: number;
    margin_free: number;
    mode: "demo" | "contest" | "real" | "unknown";
  };
  limits?: { allowed_symbols: string[]; max_order_lots: number };
  /** Emergency-stop pause (older bridges don't send it). */
  halt?: BridgeHalt;
}

export const getBridgeStatus = () => call<BridgeStatus>("/api/status", { method: "GET" });

export interface BridgePrice {
  symbol: string;
  bid: number;
  ask: number;
  time: string | null;
  age_seconds: number | null;
  /** Seconds the price has been unchanged, measured on the bridge's own clock. */
  quiet_seconds: number;
  spec: {
    digits: number;
    point: number;
    volume_min: number;
    volume_max: number;
    volume_step: number;
    contract_size: number;
    stops_level: number;
    freeze_level: number;
  };
}

/** Live quote plus the symbol's contract rules, in the shape the order planner uses. */
export async function getQuote(
  symbol: string,
): Promise<{ quote: { bid: number; ask: number }; spec: SymbolSpec; ageSeconds: number | null; quietSeconds: number }> {
  const p = await call<BridgePrice>(`/api/price?symbol=${encodeURIComponent(symbol)}`, { method: "GET" });
  return {
    quote: { bid: p.bid, ask: p.ask },
    spec: {
      digits: p.spec.digits,
      minVolume: p.spec.volume_min,
      maxVolume: p.spec.volume_max,
      volumeStep: p.spec.volume_step,
      contractSize: p.spec.contract_size,
    },
    ageSeconds: p.age_seconds,
    quietSeconds: p.quiet_seconds,
  };
}

export interface BridgeOrder {
  clientId: string;
  side: "buy" | "sell";
  orderType: "limit" | "market";
  symbol: string;
  volume: number;
  openPrice: number | null;
  stopLoss: number;
  takeProfit: number;
  expiresAt: string | null;
}

export interface BridgeTradeResult {
  ok: boolean;
  status: "checked" | "placed" | "rejected" | "failed";
  message?: string;
  retcode?: number;
  order?: number;
  deal?: number;
  duplicate?: boolean;
  check?: { retcode: number; comment: string; margin: number; margin_free_after: number; balance: number };
}

/**
 * Send (or with dryRun, only check) an order. A timeout during a real send
 * means the outcome is unknown: the caller must not assume it failed.
 */
export function sendOrder(order: BridgeOrder, dryRun: boolean): Promise<BridgeTradeResult> {
  return call<BridgeTradeResult>("/api/trade", {
    method: "POST",
    timeoutMs: dryRun ? 10_000 : 20_000,
    body: JSON.stringify({
      client_id: order.clientId,
      type: order.orderType === "market" ? order.side : `${order.side}_limit`,
      symbol: order.symbol,
      volume: order.volume,
      price: order.openPrice ?? undefined,
      sl: order.stopLoss,
      tp: order.takeProfit,
      expiration: order.expiresAt ? Math.floor(Date.parse(order.expiresAt) / 1000) : undefined,
      dry_run: dryRun,
    }),
  });
}

/* ── Trading desk: positions, history, emergency stop ────────────────────── */

export interface BridgeHalt {
  halted: boolean;
  since: string | null;
  reason: string | null;
  /** False when the pause couldn't be saved to disk (a bridge restart would lift it). */
  persisted: boolean;
}

export interface BridgePositions {
  currency: string;
  mode: "demo" | "contest" | "real" | "unknown";
  balance: number;
  equity: number;
  positions: Array<{
    ticket: string;
    symbol: string;
    side: "buy" | "sell";
    volume: number;
    open_price: number;
    current_price: number;
    sl: number | null;
    tp: number | null;
    profit: number;
    opened_at: string | null;
    /** Opened by this app (its MT5 magic number). */
    from_app: boolean;
  }>;
  orders: Array<{
    ticket: string;
    symbol: string;
    side: "buy" | "sell";
    kind: "limit" | "stop" | "stop_limit";
    volume: number;
    price: number;
    sl: number | null;
    tp: number | null;
    placed_at: string | null;
    expires_at: string | null;
    from_app: boolean;
  }>;
  /**
   * percent is null when there's nothing to measure against. base_balance: what percent is
   * measured against (start of day + deposits before the first trade); older bridges omit it.
   */
  today: {
    realized: number;
    floating: number;
    total: number;
    percent: number | null;
    since: string;
    approximate: boolean;
    start_balance?: number;
    base_balance?: number;
  };
  halt: BridgeHalt;
  time: string;
}

export const getPositions = () => call<BridgePositions>("/api/positions", { method: "GET", timeoutMs: 8_000 });

export interface BridgeDeal {
  time: string;
  /** trade: buys/sells; balance: deposits, withdrawals; credit: broker credit (never moves the balance); other: charges, corrections. */
  kind: "trade" | "balance" | "credit" | "other";
  symbol: string;
  entry: "in" | "out" | "inout" | "out_by" | "other";
  /** Profit + swap + commission + fee. */
  amount: number;
  from_app: boolean;
}

export interface BridgeDeals {
  currency: string;
  balance: number;
  approximate: boolean;
  deals: BridgeDeal[];
}

export const getDeals = (days: number) =>
  call<BridgeDeals>(`/api/deals?days=${Math.round(days)}`, { method: "GET", timeoutMs: 15_000 });

export interface BridgeCloseAll {
  ok: boolean;
  halt: BridgeHalt;
  results: Array<{ ticket: string; kind: "position" | "order"; ok: boolean; message: string; price?: number; profit?: number }>;
  remaining: number;
  message: string;
  duplicate?: boolean;
}

/**
 * Pause trading, cancel pending orders and close every position on the allowed symbols.
 * The bridge pauses before closing anything. A timeout leaves the outcome unknown.
 */
export const closeAll = (clientId: string, reason: string) =>
  call<BridgeCloseAll>("/api/close-all", {
    method: "POST",
    timeoutMs: 45_000,
    body: JSON.stringify({ client_id: clientId, reason }),
  });

export const resumeTrading = () => call<{ halt: BridgeHalt }>("/api/resume", { method: "POST" });

/** One position closed at market (works while trading is paused). A repeated client id returns the first result. */
export const closePosition = (ticket: string, clientId: string) =>
  call<{ ticket: string; kind: "position"; ok: boolean; message: string; price?: number; profit?: number; duplicate?: boolean }>("/api/close", {
    method: "POST",
    timeoutMs: 30_000,
    body: JSON.stringify({ ticket, client_id: clientId }),
  });
