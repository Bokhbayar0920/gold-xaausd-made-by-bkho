/**
 * PATCH /api/trades/{id}  { status: "closed", price? }  -> TradesResponse
 * Authorization: Bearer <access token>
 *
 * Closes one of the user's own saved trades by hand: the background check stops watching it,
 * so no TP / SL alert follows. Only an open trade changes (the same "still open" condition the
 * background close uses, so the two can't both close it). `price`: the live price, for the record.
 * Always allowed, Premium or not.
 */
import { fail, noStore, signedIn } from "@/lib/server/notify-route";
import { listTrades } from "@/lib/server/user-trades";
import type { CloseTradeRequest, TradesResponse } from "@/lib/user-trades";
import { readJson } from "@/lib/server/http";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await signedIn(request);
  if ("response" in gate) return gate.response;
  const { admin, user } = gate;
  const { id } = await params;
  if (!UUID.test(id)) return fail("BAD_REQUEST", "Invalid trade id.", 400);
  const body = (await readJson(request)) as Partial<CloseTradeRequest> | null;
  if (body?.status !== "closed") return fail("BAD_REQUEST", 'Only { "status": "closed" } is supported.', 400);
  const price = typeof body.price === "number" && Number.isFinite(body.price) && body.price > 0 && body.price < 100_000 ? Math.round(body.price * 100) / 100 : null;

  const { data, error } = await admin
    .from("user_trades")
    .update({ status: "closed", close_reason: "manual", close_price: price, closed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("status", "open")
    .select("id");
  if (error) {
    console.error("[trades] close:", error.message);
    return fail("FAILED", "Couldn't close the trade.", 502);
  }
  if (!data || data.length === 0) {
    // Not this user's, or already closed (perhaps by its stop or target a moment ago): show the current list.
    const { data: own } = await admin.from("user_trades").select("id").eq("id", id).eq("user_id", user.id);
    if (!own || own.length === 0) return fail("NOT_FOUND", "No such trade.", 404);
  }
  try {
    return Response.json({ trades: await listTrades(admin, user.id) } satisfies TradesResponse, { headers: noStore });
  } catch (err) {
    console.error("[trades]", err instanceof Error ? err.message : err);
    return fail("FAILED", "Couldn't load your trades.", 502);
  }
}
