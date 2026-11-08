/**
 * POST /api/mt5/emergency-stop  { confirm: "CLOSE_ALL", idempotencyKey: <uuid> }
 *
 * The kill switch. Owner only. The bridge first pauses trading (saved to disk,
 * so it survives a restart; /api/trade refuses every order while paused), then
 * cancels pending orders and closes every position on the allowed symbols at
 * market. Only POST /api/mt5/resume lifts the pause.
 *
 * The key goes to the bridge as the client id. A retry with the same key runs the
 * stop again while anything is still open (closing twice is harmless), and returns
 * the first result once everything is closed. Bearer auth, so a cross-site page can't
 * trigger it.
 */
import type { EmergencyStopRequest, EmergencyStopResponse } from "@/lib/mt5-api";
import { bridgeFailure, deskError, noStore, requireTrader } from "@/lib/server/desk";
import { BridgeError, closeAll } from "@/lib/server/mt5-bridge";

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const gate = await requireTrader(request);
  if ("response" in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as Partial<EmergencyStopRequest> | null;
  if (body?.confirm !== "CLOSE_ALL" || !UUID.test(String(body?.idempotencyKey ?? ""))) {
    return deskError("BAD_REQUEST", "Confirm the emergency stop first.", 400);
  }
  const at = new Date().toISOString();
  try {
    const r = await closeAll(body.idempotencyKey!, `Emergency stop from the dashboard (${at}).`);
    console.info(JSON.stringify({ event: "desk.emergency_stop", user: gate.user.id, key: body.idempotencyKey, remaining: r.remaining, closed: r.results.filter((x) => x.ok).length, at }));
    const res: EmergencyStopResponse = {
      ok: r.ok,
      halt: r.halt,
      results: r.results,
      remaining: r.remaining,
      message: r.message,
      ...(r.duplicate ? { duplicate: true } : {}),
    };
    return Response.json(res, { headers: noStore });
  } catch (err) {
    console.error(JSON.stringify({ event: "desk.emergency_stop_failed", user: gate.user.id, key: body.idempotencyKey, at, error: err instanceof Error ? err.message : String(err) }));
    // A dropped connection may have reached the bridge: the pause and closes may have happened.
    if (!(err instanceof BridgeError) || err.code === "BRIDGE_TIMEOUT" || err.code === "BRIDGE_ERROR") {
      return deskError(
        "UNKNOWN_OUTCOME",
        "The connection to MT5 dropped, so it's unknown what was closed. Press the button again (it won't close anything twice) or check the MT5 terminal.",
        502,
      );
    }
    return bridgeFailure(err, "mt5/emergency-stop");
  }
}
