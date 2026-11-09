/**
 * Turns a signal plan into one concrete MT5 order, or refuses with a plain
 * reason. Pure, so every safety rule is unit-tested without a broker.
 *
 * Rules
 *   - Hold means no trade.
 *   - The signal's levels are moved onto the broker's own price (brokers
 *     quote gold a little differently). If the broker's price is more than
 *     0.5% from the signal's, something is wrong (symbol, stale data): refuse.
 *   - Limit order at the zone's midpoint by default. It must sit on the
 *     correct side of the live quote (a buy limit below the ask).
 *   - Market order only while price is inside the entry zone. The signals
 *     say "don't chase", so the button won't either.
 *   - Stop and target must be on the correct sides of the live quote.
 *   - Volume is rounded down to the symbol's step and capped.
 *   - Target is TP1, the level the track record scores against.
 */
import type { TradePlan } from "../types";

export type OrderType = "limit" | "market";

export interface SymbolSpec {
  digits: number;
  minVolume: number;
  maxVolume: number;
  volumeStep: number;
  /** Ounces per lot for gold, usually 100. */
  contractSize: number;
}

export interface PlannedOrder {
  side: "buy" | "sell";
  orderType: OrderType;
  volume: number;
  /** Limit price; null for market orders. */
  openPrice: number | null;
  stopLoss: number;
  takeProfit: number;
  /** Pending orders expire with the signal's fill window. */
  expiresAt: string | null;
  /** Price the risk is measured from: the limit price, or the current ask/bid. */
  referencePrice: number;
  /** Loss at the stop for this volume, in the account currency (assumes a USD account for XAUUSD). */
  riskAmount: number;
  rewardAmount: number;
  /** Broker price − signal price, applied to every level. */
  offset: number;
}

export type PlanResult =
  | { ok: true; order: PlannedOrder }
  | { ok: false; code: string; message: string };

export interface PlanInput {
  plan: TradePlan;
  /** Reference price the signal was computed at. */
  signalPrice: number;
  quote: { bid: number; ask: number };
  orderType: OrderType;
  lots: number;
  /** min(user's cap, server's cap) */
  maxLots: number;
  spec: SymbolSpec;
  now: Date;
  /** Hours a pending order stays open. */
  expiryHours?: number;
  maxDeviation?: number;
}

const fail = (code: string, message: string): PlanResult => ({ ok: false, code, message });

/** Order size: rounded down to the symbol's step, then every cap applied. Shared with setup orders. */
export function sizeVolume(
  lots: number,
  maxLots: number,
  spec: SymbolSpec,
): { ok: true; volume: number } | { ok: false; code: string; message: string } {
  const cap = Math.min(maxLots, spec.maxVolume);
  const steps = Math.floor(lots / spec.volumeStep + 1e-9);
  const volume = Math.round(steps * spec.volumeStep * 100) / 100;
  if (!(volume >= spec.minVolume)) {
    return { ok: false, code: "VOLUME_TOO_SMALL", message: `The smallest order your broker accepts is ${spec.minVolume} lot.` };
  }
  if (volume > cap) {
    return { ok: false, code: "VOLUME_TOO_LARGE", message: `Your order size limit is ${cap} lot. Lower the size or raise the limit in Broker settings.` };
  }
  return { ok: true, volume };
}

export function planOrder(input: PlanInput): PlanResult {
  const { plan, quote, spec } = input;
  if (plan.recommendation === "hold") return fail("NO_SIGNAL", "The signal is Hold, so there's no trade to place.");
  if (!(quote.bid > 0 && quote.ask >= quote.bid)) return fail("NO_QUOTE", "The broker didn't return a valid price.");

  const long = plan.direction === "long";
  const mid = (quote.bid + quote.ask) / 2;
  const offset = mid - input.signalPrice;
  const maxDeviation = input.maxDeviation ?? 0.005;
  if (Math.abs(offset) > input.signalPrice * maxDeviation) {
    return fail(
      "PRICE_MISMATCH",
      `Your broker's price (${mid.toFixed(2)}) is too far from the signal's (${input.signalPrice.toFixed(2)}). Check the symbol in Broker settings.`,
    );
  }

  const p = 10 ** spec.digits;
  const round = (x: number) => Math.round(x * p) / p;
  const zoneLow = round(plan.entryZone.low + offset);
  const zoneHigh = round(plan.entryZone.high + offset);
  const entry = round((plan.entryZone.low + plan.entryZone.high) / 2 + offset);
  const stopLoss = round(plan.stopLoss + offset);
  const takeProfit = round(plan.takeProfit[0] + offset);

  // Price we'd fill at right now: buys at the ask, sells at the bid.
  const fillNow = long ? quote.ask : quote.bid;
  let openPrice: number | null = null;
  if (input.orderType === "limit") {
    // A buy limit must sit below the ask, a sell limit above the bid.
    if (long ? entry >= quote.ask : entry <= quote.bid) {
      return fail("USE_MARKET", "Price has already reached the entry. Use a market order instead.");
    }
    openPrice = entry;
  } else {
    const inZone = fillNow >= zoneLow && fillNow <= zoneHigh;
    if (!inZone) {
      const chasing = long ? fillNow > zoneHigh : fillNow < zoneLow;
      return fail(
        chasing ? "CHASING" : "PAST_ZONE",
        chasing
          ? "Price is outside the entry zone. Place a limit order at the entry instead of chasing."
          : "Price is past the entry zone and close to the stop. The setup no longer has its planned risk.",
      );
    }
  }

  const ref = openPrice ?? fillNow;
  // Stop and target must be on the correct sides, both of the entry and of the live quote.
  const stopOk = long ? stopLoss < ref && stopLoss < quote.bid : stopLoss > ref && stopLoss > quote.ask;
  const targetOk = long ? takeProfit > ref && takeProfit > quote.ask : takeProfit < ref && takeProfit < quote.bid;
  if (!stopOk) return fail("STOP_INVALID", "Price has already reached the stop level. This setup is no longer valid.");
  if (!targetOk) return fail("TARGET_INVALID", "Price has already reached the target. This setup is no longer valid.");

  const sized = sizeVolume(input.lots, input.maxLots, spec);
  if (!sized.ok) return sized;
  const volume = sized.volume;

  const units = volume * spec.contractSize;
  const expiryHours = input.expiryHours ?? 48;
  return {
    ok: true,
    order: {
      side: long ? "buy" : "sell",
      orderType: input.orderType,
      volume,
      openPrice,
      stopLoss,
      takeProfit,
      expiresAt: openPrice === null ? null : new Date(input.now.getTime() + expiryHours * 3_600_000).toISOString(),
      referencePrice: ref,
      riskAmount: Math.round(Math.abs(ref - stopLoss) * units * 100) / 100,
      rewardAmount: Math.round(Math.abs(takeProfit - ref) * units * 100) / 100,
      offset: round(offset),
    },
  };
}

/**
 * Whether a previewed order (what the user confirmed) still matches a fresh
 * plan closely enough to send. Guards against a tampered preview and against
 * a new candle moving the levels between preview and confirm.
 */
export function matchesPreview(previewed: PlannedOrder, fresh: PlannedOrder, tolerance: number): boolean {
  const near = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) <= tolerance);
  return (
    previewed.side === fresh.side &&
    previewed.orderType === fresh.orderType &&
    previewed.volume === fresh.volume &&
    near(previewed.openPrice, fresh.openPrice) &&
    near(previewed.stopLoss, fresh.stopLoss) &&
    near(previewed.takeProfit, fresh.takeProfit)
  );
}
