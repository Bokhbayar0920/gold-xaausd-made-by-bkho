/**
 * POST /api/mt5/close-position  { ticket, idempotencyKey: <uuid> }
 *
 * Close one MT5 position at market. Owner only (lib/server/desk.ts), Bearer auth, so a
 * cross-site page can't trigger it. Works while trading is paused: the pause stops new
 * orders, never a way out. The key goes to the bridge as the client id, so a retry
 * returns the first result instead of closing anything twice.
 */
import type { ClosePositionRequest, ClosePositionResponse } from "@/lib/mt5-api";
import { bridgeFailure, deskError, noStore, requireTrader } from "@/lib/server/desk";
import { BridgeError, closePosition } from "@/lib/server/mt5-bridge";

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const gate = await requireTrader(request);
  if ("response" in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as Partial<ClosePositionRequest> | null;
  const ticket = typeof body?.ticket === "string" && /^\d{1,20}$/.test(body.ticket) ? body.ticket : null;
  if (!ticket || !UUID.test(String(body?.idempotencyKey ?? ""))) return deskError("BAD_REQUEST", "Name the position to close.", 400);
  const at = new Date().toISOString();
  try {
    const r = await closePosition(ticket, body!.idempotencyKey!);
    console.info(JSON.stringify({ event: "desk.close_position", user: gate.user.id, ticket, key: body!.idempotencyKey, ok: r.ok, at }));
    const res: ClosePositionResponse = {
      ok: r.ok,
      ticket: r.ticket,
      message: r.message,
      ...(r.price !== undefined ? { price: r.price } : {}),
      ...(r.profit !== undefined ? { profit: r.profit } : {}),
      ...(r.duplicate ? { duplicate: true } : {}),
    };
    return Response.json(res, { status: r.ok ? 200 : 409, headers: noStore });
  } catch (err) {
    console.error(JSON.stringify({ event: "desk.close_position_failed", user: gate.user.id, ticket, at, error: err instanceof Error ? err.message : String(err) }));
    // A dropped connection may have reached the bridge: the position may be closed.
    if (!(err instanceof BridgeError) || err.code === "BRIDGE_TIMEOUT" || err.code === "BRIDGE_ERROR") {
      return deskError("UNKNOWN_OUTCOME", "The connection to MT5 dropped, so it's unknown whether it closed. Check the position list (it refreshes every few seconds).", 502);
    }
    return bridgeFailure(err, "mt5/close-position");
  }
}
