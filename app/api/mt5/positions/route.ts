/**
 * GET /api/mt5/positions: open positions and pending orders on the trading
 * symbol, today's account P&L and the emergency-stop state, from the MT5
 * bridge. Owner only (see lib/server/desk.ts). The dashboard polls it every
 * few seconds while it's visible.
 */
import type { PositionsResponse } from "@/lib/mt5-api";
import { bridgeFailure, noStore, requireTrader } from "@/lib/server/desk";
import { getPositions } from "@/lib/server/mt5-bridge";
import { SERVER_DAILY_LOSS_LIMIT, TRADING_SYMBOL } from "@/lib/server/trading-config";

export async function GET(request: Request) {
  const gate = await requireTrader(request);
  if ("response" in gate) return gate.response;
  try {
    const b = await getPositions();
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
