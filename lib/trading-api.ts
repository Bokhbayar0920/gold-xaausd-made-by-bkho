/** Request and response shapes of /api/broker and /api/trade. */
import type { OrderType, PlannedOrder } from "./trading/order-plan";
import type { Strategy } from "./signal/strategy";
import type { TradingMode } from "./signal/modes";

/** GET /api/broker: state of the local MT5 bridge and terminal. */
export interface BrokerStatusResponse {
  /** False when the server has no MT5_BRIDGE_TOKEN: trading is switched off. */
  configured: boolean;
  /** Whether this signed-in user is on TRADING_ALLOWED_EMAILS. */
  allowed: boolean;
  /** Bridge reachable and the terminal logged in. */
  connected: boolean;
  /** Connected and the terminal accepts orders (Algo Trading on, account allowed). */
  ready: boolean;
  /** Plain-language state for the UI. */
  message: string;
  symbol: string;
  /** min(server cap, bridge cap) per order. */
  maxLots: number;
  /** Orders need the trade PIN (TRADE_PIN on the server). Only for allowed users. */
  pinRequired?: boolean;
  /** Only for allowed users. */
  account?: {
    login: number;
    server: string;
    currency: string;
    balance: number;
    equity: number;
    marginFree: number;
    mode: "demo" | "contest" | "real" | "unknown";
  };
}

export interface TradeRequest {
  mode: "preview" | "confirm";
  /** The active setup the user is looking at (its id); the server refuses if it isn't the active one. */
  setupId?: string;
  /**
   * Instead of a setup: a manual market order from a "Buy now / Sell now" card, with that
   * card's stop loss and take profit 1 (recomputed on the server). Exactly one of setupId / manual.
   */
  manual?: "buy" | "sell";
  /** Confirm only: the trade PIN, when the server has TRADE_PIN set (BrokerStatusResponse.pinRequired). */
  pin?: string;
  /** Confirm of a manual order: the preview's seal (TradePreviewResponse.seal). */
  seal?: string;
  /** Setups always trade at market; kept for older clients and ignored. */
  orderType?: OrderType;
  lots: number;
  /** Same values the dashboard uses for the signal, so the levels match. */
  shift: number | null;
  spot: number | null;
  /** The trading mode on screen (scalp, day, swing): its levels are what gets traded. */
  tradingMode?: TradingMode;
  /** The setup engine on screen (trend or range): the setup is looked up in that engine's answer. */
  strategy?: Strategy;
  /** Required for confirm: one key per confirmation, so a retry can't double-trade. */
  idempotencyKey?: string;
  /** Required for confirm: the order the user reviewed. */
  previewed?: PlannedOrder;
}

export interface TradePreviewResponse {
  mode: "preview";
  symbol: string;
  order: PlannedOrder;
  quote: { bid: number; ask: number };
  signal: { verdict: string; score: number; conviction: number };
  /** MT5's own order_check: margin the order needs and free margin after it. */
  check: { margin: number; marginFreeAfter: number; comment: string };
  accountMode: "demo" | "contest" | "real" | "unknown";
  /** Manual orders: the reviewed order, signed by the server; send it back with the confirm. */
  seal?: string;
}

export interface TradeConfirmResponse {
  mode: "confirm";
  tradeId: string;
  status: "placed" | "rejected" | "failed" | "submitting";
  message: string;
  orderId?: string;
  /** True when this key was already used: the earlier result is returned, nothing new is sent. */
  duplicate?: boolean;
  /** Why it wasn't placed, when known: a bridge code (e.g. "TRADING_HALTED") or MT5's retcode. */
  code?: string;
}

export interface TradeErrorResponse {
  error: string;
  code: string;
}
