/**
 * POST /api/trade: place the active setup as an order on the local MT5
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
 * What gets traded is either the setup engine's one active setup (lib/signal/setups),
 * the same one the dashboard shows and locks, or a manual order (`manual: "buy" | "sell"`)
 * from a "Buy now / Sell now" card: at market with that card's stop loss and take profit 1,
 * read from the server's own signal (signal.scenarios), with no 2:1 minimum (the user decides).
 * Everything else is the same for both: preview first, lot cap, daily-loss limit, kill-switch
 * pause, idempotency key, and the trade PIN on confirm when TRADE_PIN is set (lib/server/trade-pin.ts).
 * A manual preview is sealed (lib/server/preview-seal.ts): its confirm sends exactly the reviewed
 * stop and target, as long as the fill price is within MANUAL_PRICE_TOLERANCE ($2 = 20 pips by
 * default) of the reviewed one and both levels are still on the right side of the market.
 *
 * For a setup, the request names it (setupId); if the server's active setup is a
 * different one, or there is none ("wait"), nothing is sent. Setups trade at market with their fixed stop and target,
 * and only while entering now still gives at least 2:1 (lib/trading/setup-order.ts).
 *
 * The browser never supplies prices. It sends the setup id (or buy/sell), size and
 * the same shift/spot the dashboard used, all bounded on the server.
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
import { DEFAULT_MODE, isTradingMode } from "@/lib/signal/modes";
import type {
  TradeConfirmResponse,
  TradeErrorResponse,
  TradePreviewResponse,
  TradeRequest,
} from "@/lib/trading-api";
import { MANUAL_PRICE_TOLERANCE, openSeal, sealOrder } from "@/lib/server/preview-seal";
import { checkTradePin } from "@/lib/server/trade-pin";
import { matchesPreview, type PlannedOrder } from "@/lib/trading/order-plan";
import { planMarketOrder, planSetupOrder } from "@/lib/trading/setup-order";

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
  if (mode !== "preview" && mode !== "confirm") return error("BAD_REQUEST", "Unknown request.", 400);
  const manual = body?.manual === "buy" || body?.manual === "sell" ? body.manual : null;
  const setupId = typeof body?.setupId === "string" && body.setupId.length <= 80 ? body.setupId : null;
  if (!setupId && !manual) return error("BAD_REQUEST", "Name the setup to trade.", 400);
  if (setupId && manual) return error("BAD_REQUEST", "Either a setup or a manual order, not both.", 400);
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
    // The trade PIN first (when set): nothing else about the order is checked or revealed without it.
    const pin = checkTradePin(user.id, body.pin);
    if (!pin.ok) return error(pin.code, pin.message, pin.code === "PIN_MISCONFIGURED" ? 503 : pin.code === "PIN_LOCKED" ? 429 : 403);
    const existing = await findTrade(admin, user.id, body.idempotencyKey!);
    if (existing) return Response.json(confirmBody(existing, true), { headers: noStore });
    const last = lastConfirm.get(user.id) ?? 0;
    if (Date.now() - last < 3_000) return error("TOO_FAST", "One order at a time. Wait a moment and try again.", 429);
    lastConfirm.set(user.id, Date.now());
  }

  try {
    const [signal, market, account] = await Promise.all([
      computeSignal({ shift: body.shift ?? undefined, spot: body.spot ?? undefined, mode: tradingMode, strategy: body.strategy }),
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
      return error(
        "DAILY_LOSS_UNKNOWN",
        "Today's loss can't be measured: the account had no balance at the start of the day or before today's first trade. The daily limit blocks new orders until it can.",
        409,
      );
    }
    if (account && lossLimit !== null && account.today.percent !== null && account.today.percent <= -lossLimit) {
      return error(
        "DAILY_LOSS_LIMIT",
        `Today's loss (${Math.abs(account.today.percent).toFixed(1)}%) has reached the ${lossLimit}% daily limit. New orders are blocked until 00:00 UTC.`,
        409,
      );
    }
    // Set and forget: only the one active setup trades, and only the one the user is looking at.
    const setup = manual ? null : signal.setups.status === "active" ? signal.setups.setup : null;
    if (!manual && !setup) return error("NO_SIGNAL", "Neutral (Wait): there's no active setup, so there's nothing to trade.", 409);
    if (setup && setup.id !== setupId) {
      const closed = signal.setups.closed.find((c) => c.id === setupId);
      return error(
        "SETUP_CHANGED",
        closed
          ? `That setup is over: it already reached its ${closed.outcome === "target" ? "take profit" : "stop loss"}.`
          : "That setup is no longer the active one. Refresh and review the current setup.",
        409,
      );
    }
    // Catches a closed market without blocking quiet feeds that tick in bursts. MT5's
    // order_check doesn't know trading hours, so this is checked here. The tick's age needs
    // the broker's UTC offset; "unchanged for" is measured on the bridge's own clock.
    const staleFor = market.ageSeconds ?? market.quietSeconds;
    if (staleFor > 600) {
      return error("STALE_PRICE", "MT5's last price is over 10 minutes old (market closed?). Try again when it's trading.", 409);
    }

    // A manual order uses the card the user is looking at: "Buy now" / "Sell now", stop and target 1.
    const scenario = manual ? signal.scenarios[manual === "buy" ? "buyNow" : "sellNow"] : null;
    const side: "long" | "short" = setup ? setup.side : manual === "buy" ? "long" : "short";
    let order: PlannedOrder;
    if (manual && mode === "confirm") {
      // The sealed review is what gets sent: its stop and target, untouched (the card may have
      // picked other levels since). Only the market may have moved, within the tolerance.
      const sealed = openSeal(body.seal, user.id, body.previewed);
      if (!sealed.ok) return error(sealed.code, sealed.message, 409);
      const o = sealed.order;
      const long = o.side === "buy";
      const fill = long ? market.quote.ask : market.quote.bid;
      if (!(market.quote.bid > 0 && market.quote.ask >= market.quote.bid)) return error("NO_QUOTE", "The broker didn't return a valid price.", 409);
      const moved = fill - o.ref;
      if (Math.abs(moved) > MANUAL_PRICE_TOLERANCE + 1e-9) {
        return error(
          "PRICE_MOVED",
          `Price moved $${Math.abs(moved).toFixed(2)} since you reviewed this order (the limit is $${MANUAL_PRICE_TOLERANCE.toFixed(2)}). Review it again.`,
          409,
        );
      }
      if (long ? !(o.stopLoss < market.quote.bid) : !(o.stopLoss > market.quote.ask)) {
        return error("STOP_INVALID", "Price is already past the reviewed stop loss. Review the order again.", 409);
      }
      if (long ? !(o.takeProfit > market.quote.ask) : !(o.takeProfit < market.quote.bid)) {
        return error("TARGET_INVALID", "Price is already past the reviewed take profit. Review the order again.", 409);
      }
      if (!isValidLots(o.volume)) return error("INVALID_LOTS", `Order size must be between 0.01 and ${SERVER_MAX_LOTS} lot.`, 400);
      const units = o.volume * market.spec.contractSize;
      order = {
        side: o.side,
        orderType: "market",
        volume: o.volume,
        openPrice: null,
        stopLoss: o.stopLoss,
        takeProfit: o.takeProfit,
        expiresAt: null,
        referencePrice: fill,
        riskAmount: Math.round(Math.abs(fill - o.stopLoss) * units * 100) / 100,
        rewardAmount: Math.round(Math.abs(o.takeProfit - fill) * units * 100) / 100,
        offset: typeof body.previewed?.offset === "number" ? body.previewed.offset : 0,
      };
    } else {
      const planned = setup
        ? planSetupOrder({ setup, signalPrice: signal.price, quote: market.quote, lots, maxLots: SERVER_MAX_LOTS, spec: market.spec })
        : planMarketOrder({
            side,
            stopLoss: scenario!.stop,
            takeProfit: scenario!.targets[0],
            minRewardToRisk: 0,
            source: "manual",
            signalPrice: signal.price,
            quote: market.quote,
            lots,
            maxLots: SERVER_MAX_LOTS,
            spec: market.spec,
          });
      if (!planned.ok) return error(planned.code, planned.message, 409);
      order = planned.order;
    }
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
        signal: { verdict: side === "long" ? "buy" : "sell", score: signal.score.total, conviction: signal.plan.conviction },
        check: {
          margin: check.check?.margin ?? 0,
          marginFreeAfter: check.check?.margin_free_after ?? 0,
          comment: check.check?.comment ?? "",
        },
        accountMode: status.account?.mode ?? "unknown",
        // Manual orders: the reviewed order, signed, so the confirm sends exactly these levels.
        ...(manual ? { seal: sealOrder(user.id, order) } : {}),
      };
      return Response.json(preview, { headers: noStore });
    }

    // A setup's fresh order is what gets sent; it must match what the user reviewed.
    // (A manual order was checked against its seal above.)
    const tolerance = Math.max(0.5, signal.price * 0.0005);
    if (!manual && !matchesPreview(body.previewed as PlannedOrder, order, tolerance)) {
      return error("LEVELS_CHANGED", "The levels moved since you reviewed this order. Review it again.", 409);
    }

    // Claim the key before sending: a concurrent retry hits the unique constraint instead of the broker.
    const { data: inserted, error: insertError } = await admin
      .from("trades")
      .insert({
        user_id: user.id,
        idempotency_key: body.idempotencyKey,
        symbol: TRADING_SYMBOL,
        direction: side,
        order_type: order.orderType,
        volume: order.volume,
        open_price: order.openPrice,
        stop_loss: order.stopLoss,
        take_profit: order.takeProfit,
        // The setup traded (timeframe, pattern, side and trigger bar), or "manual:buy" / "manual:sell".
        signal_verdict: setup ? setup.id : `manual:${manual}`,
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
