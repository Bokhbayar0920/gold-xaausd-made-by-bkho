/**
 * Sealed previews for manual orders. Server-only.
 *
 * A manual order's stop and target come from the "Buy now / Sell now" card, which is rebuilt
 * from chart structure on every signal: a small move in price (or in the futures-to-spot gap)
 * can make it pick a different swing, so recomputing the levels at confirm time and asking
 * them to match the preview failed whenever confirming took a while (typing a PIN on a phone).
 *
 * Instead, the preview is sealed: the exact order the user reviewed (side, size, stop, target,
 * reference price, user, expiry) is signed with an HMAC only this server can make. The confirm
 * sends it back; a valid, unexpired seal for this user proves the levels came from our own
 * preview, untouched, so those exact levels are sent. What may differ is the market: the fill
 * price can be up to MANUAL_PRICE_TOLERANCE away from the reviewed one (default $2.00, i.e.
 * 20 pips on gold); the route checks that, and that the stop and target are still valid.
 *
 * The key is derived from MT5_BRIDGE_TOKEN (set whenever trading is), so nothing new to configure.
 */
import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { PlannedOrder } from "../trading/order-plan";

/** How long a reviewed manual order can be confirmed. */
export const SEAL_TTL_MS = 3 * 60_000;

const rawTolerance = Number(process.env.MANUAL_PRICE_TOLERANCE ?? "");
/** Largest move of the fill price from the reviewed price, in dollars (0.1-10; default 2 = 20 pips). */
export const MANUAL_PRICE_TOLERANCE = Number.isFinite(rawTolerance) && rawTolerance >= 0.1 && rawTolerance <= 10 ? rawTolerance : 2;

const key = createHash("sha256").update(`gold-desk:manual-preview:${process.env.MT5_BRIDGE_TOKEN?.trim() ?? ""}`).digest();

export interface SealedOrder {
  /** User id. */
  u: string;
  side: "buy" | "sell";
  volume: number;
  stopLoss: number;
  takeProfit: number;
  /** The fill price the preview was priced at (ask for a buy, bid for a sell). */
  ref: number;
  /** Expiry, ms since epoch. */
  exp: number;
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (body: string) => createHmac("sha256", key).update(body).digest();

export function sealOrder(userId: string, order: PlannedOrder, now = Date.now()): string {
  const payload: SealedOrder = {
    u: userId,
    side: order.side,
    volume: order.volume,
    stopLoss: order.stopLoss,
    takeProfit: order.takeProfit,
    ref: order.referencePrice,
    exp: now + SEAL_TTL_MS,
  };
  const body = b64(JSON.stringify(payload));
  return `${body}.${b64(mac(body))}`;
}

export type SealCheck = { ok: true; order: SealedOrder } | { ok: false; code: "BAD_SEAL" | "SEAL_EXPIRED" | "PREVIEW_MISMATCH"; message: string };

/** Verify a seal for this user, and that the previewed order the client sent back is the sealed one. */
export function openSeal(seal: unknown, userId: string, previewed: Partial<PlannedOrder> | undefined, now = Date.now()): SealCheck {
  const bad = { ok: false as const, code: "BAD_SEAL" as const, message: "This order review isn't valid. Review the order again." };
  if (typeof seal !== "string" || seal.length > 2000) return bad;
  const [body, sig] = seal.split(".");
  if (!body || !sig) return bad;
  const want = mac(body);
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return bad;
  let o: SealedOrder;
  try {
    o = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SealedOrder;
  } catch {
    return bad;
  }
  if (o.u !== userId) return bad;
  if (!(o.exp > now)) return { ok: false, code: "SEAL_EXPIRED", message: "This review is more than 3 minutes old. Review the order again." };
  if (!previewed || previewed.side !== o.side || previewed.volume !== o.volume || previewed.stopLoss !== o.stopLoss || previewed.takeProfit !== o.takeProfit) {
    return { ok: false, code: "PREVIEW_MISMATCH", message: "The order sent doesn't match the one reviewed. Review it again." };
  }
  return { ok: true, order: o };
}
