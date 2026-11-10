/**
 * GET /api/broker: state of the local MT5 bridge and terminal.
 * Authorization: Bearer <Supabase access token>   (required)
 *
 * There's nothing to link: the bridge (python_bridge/main.py) talks to the
 * MT5 terminal on this machine, already logged in to its account. Account
 * details are only shown to users on TRADING_ALLOWED_EMAILS.
 */
import { BridgeError, getBridgeStatus, isBridgeConfigured } from "@/lib/server/mt5-bridge";
import { pinRequired } from "@/lib/server/trade-pin";
import { verifyRequestUser } from "@/lib/server/supabase-admin";
import { SERVER_MAX_LOTS, TRADING_SYMBOL, canTrade, isTradingListConfigured } from "@/lib/server/trading-config";
import type { BrokerStatusResponse, TradeErrorResponse } from "@/lib/trading-api";

const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) {
    return Response.json({ error: "Sign in to see the trading connection.", code: "SIGN_IN" } satisfies TradeErrorResponse, {
      status: 401,
      headers: noStore,
    });
  }

  const base: BrokerStatusResponse = {
    configured: isBridgeConfigured,
    allowed: await canTrade(user),
    connected: false,
    ready: false,
    message: "",
    symbol: TRADING_SYMBOL,
    maxLots: SERVER_MAX_LOTS,
  };
  if (!base.allowed) {
    return Response.json(
      {
        ...base,
        message: isTradingListConfigured
          ? "Trading is limited to the account owner."
          : "Trading is off: no one is listed in TRADING_ALLOWED_EMAILS.",
      } satisfies BrokerStatusResponse,
      { headers: noStore },
    );
  }
  if (!isBridgeConfigured) {
    return Response.json({ ...base, message: "Trading isn't set up: MT5_BRIDGE_TOKEN is missing." } satisfies BrokerStatusResponse, {
      headers: noStore,
    });
  }

  try {
    const s = await getBridgeStatus();
    const body: BrokerStatusResponse = {
      ...base,
      pinRequired,
      connected: s.connected,
      ready: s.connected && s.trading_enabled === true,
      message: s.message,
      maxLots: Math.min(SERVER_MAX_LOTS, s.limits?.max_order_lots ?? SERVER_MAX_LOTS),
      ...(s.account
        ? {
            account: {
              login: s.account.login,
              server: s.account.server,
              currency: s.account.currency,
              balance: s.account.balance,
              equity: s.account.equity,
              marginFree: s.account.margin_free,
              mode: s.account.mode,
            },
          }
        : {}),
    };
    if (s.halt?.halted) {
      body.ready = false;
      body.message = "Trading is paused by an emergency stop. Resume it in the trading desk.";
    }
    if (s.limits && !s.limits.allowed_symbols.includes(TRADING_SYMBOL)) {
      body.ready = false;
      body.message = `The bridge doesn't allow ${TRADING_SYMBOL}: add it to ALLOWED_SYMBOLS in python_bridge/.env.`;
    }
    return Response.json(body, { headers: noStore });
  } catch (err) {
    const message = err instanceof BridgeError ? err.message : "Couldn't reach the MT5 bridge.";
    if (!(err instanceof BridgeError)) console.error("[broker]", err);
    return Response.json({ ...base, message } satisfies BrokerStatusResponse, { headers: noStore });
  }
}
