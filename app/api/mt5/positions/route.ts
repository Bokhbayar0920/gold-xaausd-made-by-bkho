/**
 * GET /api/mt5/positions: open positions and pending orders on the trading
 * symbol, today's account P&L and the emergency-stop state, from the MT5
 * bridge. Owner only (see lib/server/desk.ts). The dashboard polls it every
 * few seconds while it's visible.
 *
 * Positions and orders this app placed carry the setup they were placed for: the trades
 * table (written by /api/trade) keeps the broker's order ticket, and an MT5 position opened
 * by a market order has that same ticket. A database hiccup only drops the labels.
 */
import type { PositionsResponse } from "@/lib/mt5-api";
import { bridgeFailure, noStore, requireTrader } from "@/lib/server/desk";
import { getPositions } from "@/lib/server/mt5-bridge";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";
import { SERVER_DAILY_LOSS_LIMIT, TRADING_SYMBOL } from "@/lib/server/trading-config";

/** Ticket -> setup id, for this user's orders placed through the app. */
async function setupIds(userId: string, tickets: string[]): Promise<Map<string, string>> {
  const admin = getSupabaseAdmin();
  if (!admin || tickets.length === 0) return new Map();
  try {
    const { data, error } = await admin
      .from("trades")
      .select("broker_order_id, signal_verdict")
      .eq("user_id", userId)
      .in("broker_order_id", tickets);
    if (error) throw new Error(error.message);
    return new Map((data as { broker_order_id: string; signal_verdict: string }[]).map((r) => [r.broker_order_id, r.signal_verdict]));
  } catch (err) {
    // The positions matter more than their labels: answer without them.
    console.error("[mt5/positions] trades:", err instanceof Error ? err.message : err);
    return new Map();
  }
}

export async function GET(request: Request) {
  const gate = await requireTrader(request);
  if ("response" in gate) return gate.response;
  try {
    const b = await getPositions();
    const ours = [...b.positions, ...b.orders].filter((x) => x.from_app).map((x) => x.ticket);
    const setups = await setupIds(gate.user.id, ours);
    const positions = b.positions.map((p) => ({
      ticket: p.ticket,
      symbol: p.symbol,
      side: p.side,
      volume: p.volume,
      openPrice: p.open_price,
      currentPrice: p.current_price,
      stopLoss: p.sl,
      takeProfit: p.tp,
      profit: p.profit,
      openedAt: p.opened_at,
      fromApp: p.from_app,
      setupId: setups.get(p.ticket) ?? null,
    }));
    const body: PositionsResponse = {
      symbol: TRADING_SYMBOL,
      currency: b.currency,
      accountMode: b.mode,
      balance: b.balance,
      equity: b.equity,
      floatingPnl: Math.round(positions.reduce((sum, p) => sum + p.profit, 0) * 100) / 100,
      today: b.today,
      positions,
      orders: b.orders.map((o) => ({
        ticket: o.ticket,
        symbol: o.symbol,
        side: o.side,
        kind: o.kind,
        volume: o.volume,
        price: o.price,
        stopLoss: o.sl,
        takeProfit: o.tp,
        placedAt: o.placed_at,
        expiresAt: o.expires_at,
        fromApp: o.from_app,
        setupId: setups.get(o.ticket) ?? null,
      })),
      halt: b.halt,
      serverDailyLossLimit: SERVER_DAILY_LOSS_LIMIT,
      updatedAt: b.time,
    };
    return Response.json(body, { headers: noStore });
  } catch (err) {
    return bridgeFailure(err, "mt5/positions");
  }
}
