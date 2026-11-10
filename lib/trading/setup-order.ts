/**
 * Turns the active setup (lib/signal/setups) into one MT5 market order, or
 * refuses with a plain reason. Pure, so every rule is unit-tested.
 *
 *   - The setup's stop and target are fixed: they're only moved by the gap
 *     between the broker's quote and the live spot the signal was priced at
 *     (brokers quote gold slightly differently), at most 0.05% (about $2).
 *     A bigger gap means something is wrong (symbol, stale price): refuse
 *     rather than move the locked levels.
 *   - The setup triggered at a bar close; joining later fills at today's
 *     price. The order goes only while that fill still keeps reward at least
 *     twice the risk (spread included, since buys fill at the ask and sells
 *     at the bid). Otherwise: too late, wait for the next setup.
 *   - A stop or target already reached means the setup is over.
 */
import type { ActiveSetup } from "../signal/setups/types";
import { sizeVolume, type PlanResult, type SymbolSpec } from "./order-plan";

export const MIN_REWARD_TO_RISK = 2;

export interface SetupOrderInput {
  setup: ActiveSetup;
  /** The signal's reference price (live spot) the setup's levels are expressed against. */
  signalPrice: number;
  quote: { bid: number; ask: number };
  lots: number;
  maxLots: number;
  spec: SymbolSpec;
  /** Largest broker-vs-signal gap, as a fraction of price. Default 0.0005. */
  maxDeviation?: number;
}

const fail = (code: string, message: string): PlanResult => ({ ok: false, code, message });

export function planSetupOrder(input: SetupOrderInput): PlanResult {
  const { setup, ...rest } = input;
  return planMarketOrder({
    ...rest,
    side: setup.side,
    stopLoss: setup.levels.stopLoss,
    takeProfit: setup.levels.takeProfit,
    minRewardToRisk: MIN_REWARD_TO_RISK,
    source: "setup",
  });
}

export interface MarketOrderInput extends Omit<SetupOrderInput, "setup"> {
  side: "long" | "short";
  /** Levels in the signal's terms (live spot); moved by the broker offset like a setup's. */
  stopLoss: number;
  takeProfit: number;
  /** Refuse when entering now gives less. 0 = any (a manual trade: the user decides). */
  minRewardToRisk: number;
  /** For the wording of refusals. */
  source: "setup" | "manual";
}

/**
 * One market order with a fixed stop and target, at today's price. Used for the active setup
 * (planSetupOrder: 2:1 minimum) and for a manual trade from a "Buy now / Sell now" card (the
 * card's stop and target 1; no minimum, the user decides). Same broker-offset and level checks.
 */
export function planMarketOrder(input: MarketOrderInput): PlanResult {
  const { quote, spec } = input;
  if (!(quote.bid > 0 && quote.ask >= quote.bid)) return fail("NO_QUOTE", "The broker didn't return a valid price.");

  const long = input.side === "long";
  const mid = (quote.bid + quote.ask) / 2;
  const offset = mid - input.signalPrice;
  if (Math.abs(offset) > input.signalPrice * (input.maxDeviation ?? 0.0005)) {
    return fail(
      "PRICE_MISMATCH",
      `Your broker's price (${mid.toFixed(2)}) is too far from the signal's (${input.signalPrice.toFixed(2)}). Check the symbol in Broker settings.`,
    );
  }

  const p = 10 ** spec.digits;
  const round = (x: number) => Math.round(x * p) / p;
  const stopLoss = round(input.stopLoss + offset);
  const takeProfit = round(input.takeProfit + offset);
  const fill = long ? quote.ask : quote.bid;

  const stopOk = long ? stopLoss < quote.bid : stopLoss > quote.ask;
  const targetOk = long ? takeProfit > quote.ask : takeProfit < quote.bid;
  const manual = input.source === "manual";
  if (!stopOk) {
    return fail("STOP_INVALID", manual ? "Price is already past this card's stop loss. Wait for the levels to refresh." : "Price has already reached the stop loss. This setup is over.");
  }
  if (!targetOk) {
    return fail("TARGET_INVALID", manual ? "Price is already past this card's take profit. Wait for the levels to refresh." : "Price has already reached the take profit. This setup is over.");
  }

  const risk = Math.abs(fill - stopLoss);
  const reward = Math.abs(takeProfit - fill);
  const rr = reward / risk;
  if (!(rr >= input.minRewardToRisk)) {
    return fail(
      "TOO_LATE",
      `Price has moved since the setup triggered: entering now gives ${rr.toFixed(1)}:1, under the 2:1 minimum. Wait for the next setup.`,
    );
  }

  const sized = sizeVolume(input.lots, input.maxLots, spec);
  if (!sized.ok) return sized;
  const units = sized.volume * spec.contractSize;
  return {
    ok: true,
    order: {
      side: long ? "buy" : "sell",
      orderType: "market",
      volume: sized.volume,
      openPrice: null,
      stopLoss,
      takeProfit,
      expiresAt: null,
      referencePrice: fill,
      riskAmount: Math.round(risk * units * 100) / 100,
      rewardAmount: Math.round(reward * units * 100) / 100,
      offset: round(offset),
    },
  };
}
