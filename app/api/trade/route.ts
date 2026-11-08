/**
 * POST /api/trade: place the current signal as an order on the local MT5
 * terminal, through the bridge at MT5_BRIDGE_URL (python_bridge/main.py).
 * Authorization: Bearer <Supabase access token>   (required, and the email
 * must be on TRADING_ALLOWED_EMAILS: the bridge trades the owner's account)
 *
 * Two steps, both computed entirely on the server:
 *   preview  recompute the signal, read the live quote and symbol rules from
 *            the bridge, plan the order, and have MT5 check it (order_check,
 *            nothing sent). Returns the exact order and its margin.
 *   confirm  repeat that, check it still matches what the user reviewed,
 *            claim the idempotency key, send it, record the result.
 *
 * The browser never supplies prices. It sends the order type, size and the
 * same shift/spot the dashboard used, all bounded on the server.
 *
 * Refused while trading is paused by the kill switch (the bridge checks), and
 * once today's account loss reaches the daily limit: the user's setting
 * (X-Max-Daily-Loss header) or MAX_DAILY_LOSS_PERCENT, whichever is lower.
 */
import { DAILY_LOSS_HEADER } from "@/lib/mt5-api";
import { BridgeError, getBridgeStatus, getPositions, getQuote, isBridgeConfigured, sendOrder, type BridgeOrder } from "@/lib/server/mt5-bridge";
import { computeSignal } from "@/lib/server/signal-service";
import { getSupabaseAdmin, verifyRequestUser } from "@/lib/server/supabase-admin";
import {
  SERVER_MAX_LOTS,
  TRADING_SYMBOL,
  canTrade,
  effectiveDailyLossLimit,
  isValidLots,
  parseDailyLossHeader,
} from "@/lib/server/trading-config";
import { DEFAULT_MODE, isTradingMode, MODE_PROFILES } from "@/lib/signal/modes";
import type {
  TradeConfirmResponse,
  TradeErrorResponse,
  TradePreviewResponse,
  TradeRequest,
} from "@/lib/trading-api";
import { matchesPreview, planOrder, type PlannedOrder } from "@/lib/trading/order-plan";

export const maxDuration = 30;

const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const error = (code: string, message: string, status: number) =>
  Response.json({ error: message, code } satisfies TradeErrorResponse, { status, headers: noStore });

/** At most one confirmation every 3 seconds, per user and server instance. */
const lastConfirm = new Map<string, number>();

type TradeRow = { id: string; status: TradeConfirmResponse["status"]; message: string | null; broker_order_id: string | null };
type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

export async function POST(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) return error("SIGN_IN", "Sign in to trade.", 401);
  if (!(await canTrade(user))) return error("NOT_ALLOWED", "Trading is limited to the account owner.", 403);
  if (!isBridgeConfigured) return error("NOT_CONFIGURED", "Trading isn't set up: MT5_BRIDGE_TOKEN is missing.", 503);
  const admin = getSupabaseAdmin();
  // The trades table is the idempotency guard, so no database means no orders.
  if (!admin) return error("NOT_CONFIGURED", "The database isn't set up, so orders can't be recorded safely.", 503);

  const body = (await request.json().catch(() => null)) as Partial<TradeRequest> | null;
  const mode = body?.mode;
  const orderType = body?.orderType;
  if (mode !== "preview" && mode !== "confirm") return error("BAD_REQUEST", "Unknown request.", 400);
  if (orderType !== "limit" && orderType !== "market") return error("BAD_REQUEST", "Choose a limit or market order.", 400);
  if (!isValidLots(body?.lots)) return error("INVALID_LOTS", `Order size must be between 0.01 and ${SERVER_MAX_LOTS} lot.`, 400);
  const lots = body.lots;
  // The same mode as on screen, so the order uses the levels the user saw (and that mode's expiry).
  const tradingMode = isTradingMode(body?.tradingMode) ? body.tradingMode : DEFAULT_MODE;
  if (mode === "confirm" && (!UUID.test(String(body?.idempotencyKey ?? "")) || !body?.previewed)) {
    return error("BAD_REQUEST", "Review the order before confirming it.", 400);
  }
  // The user's Max daily drawdown setting (header), capped by MAX_DAILY_LOSS_PERCENT.
  const userLossLimit = parseDailyLossHeader(request.headers.get(DAILY_LOSS_HEADER));
  if (userLossLimit === "invalid") return error("BAD_REQUEST", "The max daily drawdown setting is invalid. Check it in the risk settings.", 400);
  const lossLimit = effectiveDailyLossLimit(userLossLimit);

  // A confirmation that was already processed returns its result; nothing new is sent.
  if (mode === "confirm") {
    const existing = await findTrade(admin, user.id, body.idempotencyKey!);
    if (existing) return Response.json(confirmBody(existing, true), { headers: noStore });
    const last = lastConfirm.get(user.id) ?? 0;
    if (Date.now() - last < 3_000) return error("TOO_FAST", "One order at a time. Wait a moment and try again.", 429);
    lastConfirm.set(user.id, Date.now());
  }

  try {
    const [signal, market, account] = await Promise.all([
      computeSignal({ shift: body.shift ?? undefined, spot: body.spot ?? undefined, mode: tradingMode }),
      getQuote(TRADING_SYMBOL),
      // Pause state and today's P&L. Needed when a daily limit is set (no answer = no order);
      // otherwise only used to explain a pause up front (the bridge refuses paused orders anyway).
      lossLimit === null ? getPositions().catch(() => null) : getPositions(),
    ]);
    if (account?.halt.halted) {
      return error("TRADING_HALTED", "Trading is paused by an emergency stop. Resume it in the trading desk first.", 409);
    }
    // Daily loss limit: today's realized + floating result for the whole account, since 00:00 UTC.
    if (account && lossLimit !== null && account.today.percent === null) {
      return error("DAILY_LOSS_UNKNOWN", "Today's loss can't be measured (no starting balance), so the daily limit blocks new orders.", 409);
    }
    if (account && lossLimit !== null && account.today.percent !== null && account.today.percent <= -lossLimit) {
      return error(
        "DAILY_LOSS_LIMIT",
        `Today's loss (${Math.abs(account.today.percent).toFixed(1)}%) has reached the ${lossLimit}% daily limit. New orders are blocked until 00:00 UTC.`,
        409,
      );
    }
    const { plan } = signal;
    if (plan.recommendation === "hold") return error("NO_SIGNAL", "The signal is Hold, so there's no trade to place.", 409);
    // Catches a closed market without blocking quiet feeds that tick in bursts. MT5's
    // order_check doesn't know trading hours, so this is checked here. The tick's age needs
    // the broker's UTC offset; "unchanged for" is measured on the bridge's own clock.
    const staleFor = market.ageSeconds ?? market.quietSeconds;
    if (staleFor > 600) {
      return error("STALE_PRICE", "MT5's last price is over 10 minutes old (market closed?). Try again when it's trading.", 409);
    }

    const planned = planOrder({
      plan,
      signalPrice: signal.price,
      quote: market.quote,
      orderType,
      lots,
      maxLots: SERVER_MAX_LOTS,
      spec: market.spec,
      now: new Date(),
      // Limit orders expire with the mode: 2 h scalp, 12 h day trade, 5 days swing.
      expiryHours: MODE_PROFILES[tradingMode].risk.orderExpiryHours,
    });
    if (!planned.ok) return error(planned.code, planned.message, 409);
    const order = planned.order;
    const toBridge = (clientId: string): BridgeOrder => ({ clientId, symbol: TRADING_SYMBOL, ...order });

    if (mode === "preview") {
      // MT5's own check (margin, market open, symbol rules). Nothing is sent.
      const [check, status] = await Promise.all([
        // The bridge accepts client ids of 8-40 characters: "pv" + 32 hex digits.
        sendOrder(toBridge(`pv${crypto.randomUUID().replace(/-/g, "")}`), true),
        getBridgeStatus(),
      ]);
      const preview: TradePreviewResponse = {
        mode,
        symbol: TRADING_SYMBOL,
        order,
        quote: market.quote,
        signal: { verdict: plan.recommendation, score: signal.score.total, conviction: plan.conviction },
        check: {
          margin: check.check?.margin ?? 0,
          marginFreeAfter: check.check?.margin_free_after ?? 0,
          comment: check.check?.comment ?? "",
        },
        accountMode: status.account?.mode ?? "unknown",
      };
      return Response.json(preview, { headers: noStore });
    }

    // The fresh order is what gets sent; it must match what the user reviewed.
    const tolerance = Math.max(0.5, signal.price * 0.0005);
    if (!matchesPreview(body.previewed as PlannedOrder, order, tolerance)) {
      return error("LEVELS_CHANGED", "The levels moved since you reviewed this order. Review it again.", 409);
    }

    // Claim the key before sending: a concurrent retry hits the unique constraint instead of the broker.
    const { data: inserted, error: insertError } = await admin
      .from("trades")
      .insert({
        user_id: user.id,
        idempotency_key: body.idempotencyKey,
        symbol: TRADING_SYMBOL,
        direction: plan.direction,
        order_type: order.orderType,
        volume: order.volume,
        open_price: order.openPrice,
        stop_loss: order.stopLoss,
        take_profit: order.takeProfit,
        signal_verdict: plan.recommendation,
        signal_score: Math.round(signal.score.total * 1000) / 1000,
      })
      .select("id, status, message, broker_order_id")
      .single();
    if (insertError) {
      if (insertError.code === "23505") {
        const existing = await findTrade(admin, user.id, body.idempotencyKey!);
        if (existing) return Response.json(confirmBody(existing, true), { headers: noStore });
      }
      console.error("[trade] insert", insertError.message);
      return error("UNAVAILABLE", "Couldn't record the order, so it wasn't sent. Try again.", 502);
    }

    // The bridge also remembers client ids, so a resend with the same key can't double-trade there either.
    let status: TradeConfirmResponse["status"];
    let message: string;
    let orderId: string | undefined;
    let code: string | null = null;
    try {
      const sent = await sendOrder(toBridge(String(body.idempotencyKey)), false);
      status = sent.ok ? "placed" : sent.status === "failed" ? "failed" : "rejected";
      message = sent.message ?? (sent.ok ? "Order placed." : "The order wasn't placed.");
      orderId = sent.order ? String(sent.order) : undefined;
      code = sent.retcode !== undefined ? String(sent.retcode) : null;
    } catch (err) {
      // Every error the bridge returns happens before order_send, so nothing was sent. Only a
      // timeout or an unexpected server error leaves the outcome open.
      const uncertain = !(err instanceof BridgeError) || err.code === "BRIDGE_TIMEOUT" || err.code === "BRIDGE_ERROR";
      if (!uncertain) {
        status = "rejected";
        message = err.message;
        code = err.code;
      } else {
        // Timeout or dropped connection: the order may have reached MT5.
        status = "failed";
        message = "The connection to MT5 dropped while sending, so the result is unknown. Check your MT5 terminal before trying again.";
        code = err instanceof BridgeError ? err.code : "UNKNOWN";
      }
    }

    const { error: updateError } = await admin
      .from("trades")
      .update({ status, broker_order_id: orderId ?? null, broker_code: code, message })
      .eq("id", inserted.id);
    if (updateError) console.error("[trade] update", updateError.message);

    const confirm: TradeConfirmResponse = {
      mode: "confirm",
      tradeId: inserted.id,
      status,
      message,
      orderId,
      ...(status !== "placed" && code ? { code } : {}),
    };
    return Response.json(confirm, { headers: noStore });
  } catch (err) {
    if (err instanceof BridgeError) return error(err.code, err.message, err.status);
    console.error("[trade]", err);
    return error("UNAVAILABLE", "Couldn't reach the market data or MT5. Nothing was sent. Try again shortly.", 502);
  }
}

async function findTrade(admin: Admin, userId: string, key: string) {
  const { data } = await admin
    .from("trades")
    .select("id, status, message, broker_order_id")
    .eq("user_id", userId)
    .eq("idempotency_key", key)
    .maybeSingle();
  return data as TradeRow | null;
}

function confirmBody(row: TradeRow, duplicate: boolean): TradeConfirmResponse {
  return {
    mode: "confirm",
    tradeId: row.id,
    status: row.status,
    message: row.message ?? (row.status === "submitting" ? "This order is still being sent." : ""),
    orderId: row.broker_order_id ?? undefined,
    duplicate,
  };
}
