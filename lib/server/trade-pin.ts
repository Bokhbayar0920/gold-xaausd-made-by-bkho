/**
 * Optional trade PIN: a second lock on placing orders. Server-only.
 *
 * Being signed in as a TRADING_ALLOWED_EMAILS account is already required to trade; this
 * guards against someone using that account's open session (an unlocked phone, a shared
 * computer). With TRADE_PIN set (4-64 characters), every order confirmation must carry it.
 * It's checked here, on the server, never in the browser (a browser check can be skipped by
 * calling the API directly).
 *
 * Compared in constant time (as SHA-256 digests). After 5 wrong PINs within 15 minutes the
 * account is locked out of confirming orders for 15 minutes. The counter lives in this
 * server instance's memory: it slows guessing a lot but resets when Vercel starts a new
 * instance, so pick a PIN that isn't trivial (not 1234 or a birthday).
 */
import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

const PIN = process.env.TRADE_PIN?.trim() ?? "";
/** "off": no TRADE_PIN; "on": required; "invalid": set but shorter than 4 (orders are refused until fixed). */
export const pinStatus: "off" | "on" | "invalid" = !PIN ? "off" : PIN.length >= 4 && PIN.length <= 64 ? "on" : "invalid";
export const pinRequired = pinStatus !== "off";

const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;
const attempts = new Map<string, { fails: number[]; lockedUntil: number }>();

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

export type PinCheck =
  | { ok: true }
  | { ok: false; code: "PIN_REQUIRED" | "PIN_WRONG" | "PIN_LOCKED" | "PIN_MISCONFIGURED"; message: string };

/** Check `given` for `userId`. Call only for order confirmations. */
export function checkTradePin(userId: string, given: unknown, now = Date.now()): PinCheck {
  if (pinStatus === "off") return { ok: true };
  if (pinStatus === "invalid") {
    return { ok: false, code: "PIN_MISCONFIGURED", message: "TRADE_PIN is set but shorter than 4 characters (or over 64). Fix it in the server settings; no order is sent until then." };
  }
  const entry = attempts.get(userId) ?? { fails: [], lockedUntil: 0 };
  if (entry.lockedUntil > now) {
    const minutes = Math.ceil((entry.lockedUntil - now) / 60_000);
    return { ok: false, code: "PIN_LOCKED", message: `Too many wrong PINs. Orders are locked for ${minutes} more minute${minutes === 1 ? "" : "s"}.` };
  }
  if (typeof given !== "string" || given.length === 0) return { ok: false, code: "PIN_REQUIRED", message: "Enter your trade PIN to place the order." };
  if (given.length <= 64 && timingSafeEqual(digest(given.trim()), digest(PIN))) {
    attempts.delete(userId);
    return { ok: true };
  }
  entry.fails = [...entry.fails.filter((t) => now - t < WINDOW_MS), now];
  if (entry.fails.length >= MAX_FAILS) {
    entry.lockedUntil = now + LOCK_MS;
    entry.fails = [];
    attempts.set(userId, entry);
    console.warn(JSON.stringify({ event: "trade.pin_locked", user: userId, at: new Date(now).toISOString() }));
    return { ok: false, code: "PIN_LOCKED", message: "Too many wrong PINs. Orders are locked for 15 minutes." };
  }
  attempts.set(userId, entry);
  const left = MAX_FAILS - entry.fails.length;
  return { ok: false, code: "PIN_WRONG", message: `Wrong PIN. ${left} attempt${left === 1 ? "" : "s"} left before a 15-minute lock.` };
}
