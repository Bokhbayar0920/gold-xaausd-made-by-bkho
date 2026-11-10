/**
 * Trades a user saved for TP / SL price alerts: the shapes of /api/trades and the pure rules,
 * shared by the routes, the background check (lib/server/trade-alerts.ts) and the dashboard.
 */
import { SETUP_ID_PATTERN } from "./alerts";

export type TradeSide = "long" | "short";
/** How a trade closed: the price reached the take profit or the stop loss, or the user closed it. */
export type CloseReason = "tp" | "sl" | "manual";

export interface SavedTrade {
  id: string;
  /** The setup the levels came from; null when typed by hand. */
  setupId: string | null;
  side: TradeSide;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  lots: number | null;
  status: "open" | "closed";
  closeReason: CloseReason | null;
  closePrice: number | null;
  closedAt: string | null;
  createdAt: string;
  /** The Telegram alert for a TP / SL close: null while pending, then sent, skipped (alerts off) or failed. */
  alert: "sent" | "skipped" | "failed" | null;
}

/** POST /api/trades */
export interface SaveTradeRequest {
  side: TradeSide;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  lots?: number | null;
  setupId?: string | null;
}

/** GET /api/trades, and the answer to every change: open trades, then the recently closed. */
export interface TradesResponse {
  trades: SavedTrade[];
  /** POST only: a new trade, or the open one already saved for that setup. */
  saved?: "created" | "existing";
}

/** PATCH /api/trades/{id}: close it by hand (no more alerts). `price`: the live price, for the record. */
export interface CloseTradeRequest {
  status: "closed";
  price?: number;
}

/** Open saved trades per user. */
export const MAX_OPEN_TRADES = 20;
/** Closed trades stay listed this long. */
export const CLOSED_LIST_MS = 7 * 24 * 3600_000;

const r2 = (n: number) => Math.round(n * 100) / 100;
const price = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 100_000 ? r2(v) : null);

/** A save request checked field by field, levels rounded to the cent; null when anything is off. */
export function parseSaveTrade(v: unknown): Required<SaveTradeRequest> | null {
  const b = v as Partial<SaveTradeRequest> | null;
  if (!b || typeof b !== "object") return null;
  if (b.side !== "long" && b.side !== "short") return null;
  const entry = price(b.entry);
  const stopLoss = price(b.stopLoss);
  const takeProfit = price(b.takeProfit);
  if (entry === null || stopLoss === null || takeProfit === null) return null;
  // Stop on the losing side of the entry, target on the winning side.
  const dir = b.side === "long" ? 1 : -1;
  if (!(dir * (entry - stopLoss) > 0 && dir * (takeProfit - entry) > 0)) return null;
  let lots: number | null = null;
  if (b.lots !== undefined && b.lots !== null) {
    if (typeof b.lots !== "number" || !Number.isFinite(b.lots) || b.lots < 0.01 || b.lots > 100) return null;
    lots = r2(b.lots);
  }
  let setupId: string | null = null;
  if (b.setupId !== undefined && b.setupId !== null) {
    if (typeof b.setupId !== "string" || !SETUP_ID_PATTERN.test(b.setupId)) return null;
    setupId = b.setupId;
  }
  return { side: b.side, entry, stopLoss, takeProfit, lots, setupId };
}

export interface LevelHit {
  reason: "tp" | "sl";
  /** The price that reached the level (a gap can go past it). */
  price: number;
  /** UNIX ms of that price. */
  at: number;
}

/**
 * The first price at or through the stop or the target, among `samples` ([UNIX ms, price],
 * oldest first) after `sinceMs` (when the trade was saved). Null when neither was reached.
 */
export function findLevelHit(
  trade: { side: TradeSide; stopLoss: number; takeProfit: number },
  samples: readonly (readonly [number, number])[],
  sinceMs: number,
): LevelHit | null {
  const dir = trade.side === "long" ? 1 : -1;
  for (const [at, p] of samples) {
    if (at < sinceMs) continue;
    if (dir * (p - trade.stopLoss) <= 0) return { reason: "sl", price: p, at };
    if (dir * (p - trade.takeProfit) >= 0) return { reason: "tp", price: p, at };
  }
  return null;
}
