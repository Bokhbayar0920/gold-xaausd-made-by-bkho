/**
 * Request and response shapes of the owner-only trading desk routes:
 *
 *   GET  /api/mt5/positions       open positions, pending orders, today's P&L, halt state
 *   GET  /api/mt5/performance     win rate, profit factor, max drawdown from MT5 deal history
 *   POST /api/mt5/emergency-stop  close every position, cancel pending orders, pause trading
 *   POST /api/mt5/resume          allow new orders again
 *   POST /api/mt5/close-position  close one position by ticket
 *
 * All four need `Authorization: Bearer <access token>` of a user who may trade
 * (TRADING_ALLOWED_EMAILS); others get 401/403. Errors use TradeErrorResponse
 * ({ error, code }) from ./trading-api. Money is in the account currency.
 */

export type Side = "buy" | "sell";

/** One open position on an allowed symbol (XAUUSD). */
export interface LivePosition {
  /** MT5 position ticket, as a string (tickets are 64-bit). */
  ticket: string;
  symbol: string;
  side: Side;
  volume: number;
  openPrice: number;
  /** Bid for buys, ask for sells: the price the position would close at. */
  currentPrice: number;
  /** Null when the position has none. */
  stopLoss: number | null;
  takeProfit: number | null;
  /** Floating profit (negative = loss), including swap. */
  profit: number;
  /** UTC ISO time it opened; null until the bridge has learned the broker's clock offset. */
  openedAt: string | null;
  /** Opened by this app (its MT5 magic number), not by hand in the terminal. */
  fromApp: boolean;
  /** The setup it was opened for (from the trades table), when this app placed it. */
  setupId: string | null;
}

/** A pending (limit/stop) order on an allowed symbol. */
export interface PendingOrder {
  ticket: string;
  symbol: string;
  side: Side;
  kind: "limit" | "stop" | "stop_limit";
  volume: number;
  price: number;
  stopLoss: number | null;
  takeProfit: number | null;
  placedAt: string | null;
  expiresAt: string | null;
  fromApp: boolean;
  /** The setup it was placed for (from the trades table), when this app placed it. */
  setupId: string | null;
}

/** Whether new orders are paused (by the kill switch). Kept by the bridge, so it survives restarts. */
export interface HaltState {
  halted: boolean;
  /** UTC ISO. */
  since: string | null;
  reason: string | null;
  /**
   * False when the pause couldn't be saved to disk: it holds until the bridge restarts,
   * but a restart would lift it. The UI should warn.
   */
  persisted: boolean;
}

/** Today's result for the whole account (all symbols), since 00:00 UTC. */
export interface TodayPnl {
  /** Closed deals today, after commission and swap. */
  realized: number;
  /** Open positions now (all symbols). */
  floating: number;
  /** realized + floating. */
  total: number;
  /**
   * total as a % of the balance at the start of the day plus deposits/withdrawals made
   * before the day's first trade (negative = loss). So an account funded today is measured
   * against its deposit, and money added after trading began can't dilute a loss. Null when
   * there's nothing to measure against; a daily limit then refuses new orders rather than
   * assume no loss.
   */
  percent: number | null;
  /** UTC ISO start of the day used. */
  since: string;
  /** True when the broker's clock offset isn't known yet, so "today" may be off by a few hours. */
  approximate: boolean;
}

/** GET /api/mt5/positions */
export interface PositionsResponse {
  symbol: string;
  currency: string;
  accountMode: "demo" | "contest" | "real" | "unknown";
  balance: number;
  equity: number;
  /** Sum of `profit` over `positions` (allowed symbols only). */
  floatingPnl: number;
  today: TodayPnl;
  positions: LivePosition[];
  orders: PendingOrder[];
  halt: HaltState;
  /** Server-side limit from MAX_DAILY_LOSS_PERCENT, or null. The user's own setting is applied on top. */
  serverDailyLossLimit: number | null;
  /** UTC ISO, when the bridge answered. */
  updatedAt: string;
}

/** GET /api/mt5/performance?days=90 (7..365). Closed deals on allowed symbols. */
export interface PerformanceResponse {
  days: number;
  /** UTC ISO start of the window. */
  since: string;
  currency: string;
  /** Closing deals (a partial close counts as one). */
  totalTrades: number;
  wins: number;
  losses: number;
  /** wins / (wins + losses) × 100; null with no decided trades. Break-even deals don't count. */
  winRate: number | null;
  grossProfit: number;
  /** Positive number. */
  grossLoss: number;
  netProfit: number;
  /** grossProfit / grossLoss; null when there are no losses (shown as "—" or "∞"). */
  profitFactor: number | null;
  /** Largest peak-to-trough fall of the account balance in the window, in % (0 = none). Deposits and withdrawals don't count as gains or losses. */
  maxDrawdownPercent: number;
  /** True while the broker's clock offset is unknown: the window's edges may be off by a few hours. */
  approximate: boolean;
}

/** POST /api/mt5/emergency-stop */
export interface EmergencyStopRequest {
  /** Must be exactly "CLOSE_ALL": a typo-proof guard against accidental calls. */
  confirm: "CLOSE_ALL";
  /** A fresh UUID per press; a retry with the same key returns the first result. */
  idempotencyKey: string;
}

/** POST /api/mt5/close-position */
export interface ClosePositionRequest {
  /** The MT5 position ticket (digits, as a string: tickets are 64-bit). */
  ticket: string;
  /** A fresh UUID per press; a retry with the same key returns the first result. */
  idempotencyKey: string;
}

export interface ClosePositionResponse {
  ok: boolean;
  ticket: string;
  message: string;
  price?: number;
  profit?: number;
  duplicate?: boolean;
}

export interface CloseResult {
  ticket: string;
  kind: "position" | "order";
  ok: boolean;
  message: string;
  /** Positions: the price it closed at, and the realized profit when known. */
  price?: number;
  profit?: number;
}

export interface EmergencyStopResponse {
  /** True when nothing is left open. */
  ok: boolean;
  /** halt.halted is always true: trading is paused before anything is closed, even if some closes fail. */
  halt: HaltState;
  results: CloseResult[];
  /** Positions/orders still open afterwards (0 = everything closed). */
  remaining: number;
  message: string;
  /** This key was used before and nothing was left open, so the earlier result is returned. */
  duplicate?: boolean;
}

/** POST /api/mt5/resume (no body) */
export interface ResumeResponse {
  halt: HaltState;
}

/** Header the client sends with /api/trade: the user's Max Daily Drawdown setting, in %. */
export const DAILY_LOSS_HEADER = "X-Max-Daily-Loss";

/** Allowed range for the Max Daily Drawdown setting, shared by client and server. */
export const DAILY_LOSS_LIMITS = { min: 0.5, max: 50, default: 5 } as const;

/** The daily loss limit in force: the stricter (lower) of the user's setting and the server's, or null. */
export function strictestDailyLossLimit(user: number | null, server: number | null): number | null {
  if (user === null) return server;
  if (server === null) return user;
  return Math.min(user, server);
}
