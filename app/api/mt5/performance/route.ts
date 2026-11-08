/**
 * GET /api/mt5/performance?days=90: win rate, profit factor, max drawdown and
 * trade count from the account's MT5 deal history (lib/trading/performance.ts).
 * Owner only. `days` is 7 to 365 (default 90).
 */
import type { PerformanceResponse } from "@/lib/mt5-api";
import { bridgeFailure, deskError, noStore, requireTrader } from "@/lib/server/desk";
import { getDeals } from "@/lib/server/mt5-bridge";
import { TRADING_SYMBOL } from "@/lib/server/trading-config";
import { computePerformance } from "@/lib/trading/performance";

export async function GET(request: Request) {
  const gate = await requireTrader(request);
  if ("response" in gate) return gate.response;
  const raw = new URL(request.url).searchParams.get("days") ?? "90";
  const days = Number(raw);
  if (!/^\d{1,3}$/.test(raw) || days < 7 || days > 365) return deskError("BAD_REQUEST", "days must be 7 to 365.", 400);
  try {
    const history = await getDeals(days);
    const perf = computePerformance(history.deals, history.balance, new Set([TRADING_SYMBOL]));
    const body: PerformanceResponse = {
      days,
      since: new Date(Date.now() - days * 86_400_000).toISOString(),
      currency: history.currency,
      approximate: history.approximate,
      ...perf,
    };
    return Response.json(body, { headers: noStore });
  } catch (err) {
    return bridgeFailure(err, "mt5/performance");
  }
}
