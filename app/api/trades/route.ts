/**
 * The signed-in user's saved trades, watched in the background for their TP / SL.
 *
 *   GET  /api/trades                       -> TradesResponse (open, then closed in the last week)
 *   POST /api/trades  SaveTradeRequest      -> TradesResponse
 *
 * Authorization: Bearer <access token>. Stored in public.user_trades; the alert job
 * (/api/cron/setup-alerts) closes a trade when the price reaches its stop or target and sends
 * one Telegram alert. Saving needs Premium (alerts are Premium only): 403 PREMIUM_REQUIRED.
 * Saving the same setup twice returns the open trade rather than a second one.
 */
import { MAX_OPEN_TRADES, parseSaveTrade, type TradesResponse } from "@/lib/user-trades";
import { userAllowed } from "@/lib/server/alert-access";
import { fail, noStore, premiumRequired, signedIn } from "@/lib/server/notify-route";
import { listTrades } from "@/lib/server/user-trades";
import { readJson } from "@/lib/server/http";

/** Each user's recent saves: a stuck client can't fill the table. */
const recent = new Map<string, number[]>();

async function list(admin: Parameters<typeof listTrades>[0], userId: string, saved?: TradesResponse["saved"]): Promise<Response> {
  try {
    return Response.json({ trades: await listTrades(admin, userId), saved } satisfies TradesResponse, { headers: noStore });
  } catch (err) {
    console.error("[trades]", err instanceof Error ? err.message : err);
    return fail("FAILED", "Couldn't load your trades.", 502);
  }
}

export async function GET(request: Request) {
  const gate = await signedIn(request);
  if ("response" in gate) return gate.response;
  return list(gate.admin, gate.user.id);
}

export async function POST(request: Request) {
  const gate = await signedIn(request);
  if ("response" in gate) return gate.response;
  const { admin, user } = gate;
  const trade = parseSaveTrade(await readJson(request));
  if (!trade) return fail("BAD_REQUEST", "Side, entry, stop loss and take profit are needed, with the stop and target on opposite sides of the entry.", 400);
  if (!(await userAllowed(admin, user.id))) return premiumRequired();

  const now = Date.now();
  const mine = (recent.get(user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 10) return fail("TOO_MANY", "Too many saves in the last minute.", 429);
  recent.set(user.id, [...mine, now]);

  if (trade.setupId) {
    const { data: same } = await admin.from("user_trades").select("id").eq("user_id", user.id).eq("status", "open").eq("setup_id", trade.setupId);
    if (same && same.length > 0) return list(admin, user.id, "existing");
  }
  const { count, error: countError } = await admin
    .from("user_trades")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .eq("status", "open");
  if (countError) return fail("FAILED", "Couldn't save the trade.", 502);
  if ((count ?? 0) >= MAX_OPEN_TRADES) return fail("LIMIT", `At most ${MAX_OPEN_TRADES} open saved trades.`, 409);

  const { error } = await admin.from("user_trades").insert({
    user_id: user.id,
    setup_id: trade.setupId,
    side: trade.side,
    entry: trade.entry,
    stop_loss: trade.stopLoss,
    take_profit: trade.takeProfit,
    lots: trade.lots,
  });
  if (error) {
    console.error("[trades] save:", error.message);
    return fail("FAILED", "Couldn't save the trade.", 502);
  }
  return list(admin, user.id, "created");
}
