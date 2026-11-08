/**
 * Shared gate for the owner-only trading desk routes (/api/mt5/*): a verified
 * Bearer token of a user who may trade (canTrade re-checks the account in the
 * database), and a configured bridge. Server-only.
 */
import "server-only";
import type { TradeErrorResponse } from "../trading-api";
import { BridgeError, isBridgeConfigured } from "./mt5-bridge";
import { verifyRequestUser, type VerifiedUser } from "./supabase-admin";
import { canTrade } from "./trading-config";

export const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };

export const deskError = (code: string, message: string, status: number) =>
  Response.json({ error: message, code } satisfies TradeErrorResponse, { status, headers: noStore });

/**
 * canTrade answers, per user, for 60 s. The positions poll runs every few seconds and
 * canTrade reads the user from the database; a revoked or banned owner loses the desk
 * within a minute. Only "yes" is cached, so a "no" is never stale. /api/trade doesn't
 * use this: every order checks afresh.
 */
const ALLOWED_TTL_MS = 60_000;
const allowedUntil = new Map<string, number>();

async function canUseDesk(user: VerifiedUser): Promise<boolean> {
  const until = allowedUntil.get(user.id);
  if (until !== undefined && until > Date.now()) return true;
  const ok = await canTrade(user);
  if (ok) allowedUntil.set(user.id, Date.now() + ALLOWED_TTL_MS);
  else allowedUntil.delete(user.id);
  return ok;
}

/** The owner, or the response to send instead. */
export async function requireTrader(request: Request): Promise<{ user: VerifiedUser } | { response: Response }> {
  const user = await verifyRequestUser(request);
  if (!user) return { response: deskError("SIGN_IN", "Sign in first.", 401) };
  if (!(await canUseDesk(user))) return { response: deskError("NOT_ALLOWED", "The trading desk is limited to the account owner.", 403) };
  if (!isBridgeConfigured) return { response: deskError("NOT_CONFIGURED", "Trading isn't set up: MT5_BRIDGE_TOKEN is missing.", 503) };
  return { user };
}

/** A bridge failure as a response; anything unexpected is logged and reported generically. */
export function bridgeFailure(err: unknown, tag: string): Response {
  if (err instanceof BridgeError) return deskError(err.code, err.message, err.status);
  console.error(`[${tag}]`, err);
  return deskError("UNAVAILABLE", "Couldn't reach MT5. Try again shortly.", 502);
}
