/**
 * Shared plumbing for the strategy modules: the scan input, pricing a trigger into a standardized
 * StrategySetup (side space → real prices, spread, costs, R:R), and tracking a setup to its stop
 * or target the same way the Strict Trend engine does (every bar after the trigger; a bar touching
 * both counts as the stop).
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import { findRange } from "../setups/range-engine";
import type { SetupSide } from "../setups/types";
import { COSTS, STRATEGY_NAMES } from "./config";
import type { ChartPair } from "./context";
import { confidenceAt, type RegimeSeries } from "./regime";
import type { Candidate, Confirmation, Management, Regime, StrategyId, StrategySetup, Variant, Zone } from "./types";

/** One chart, as a module sees it. */
export interface ChartInput {
  tf: ChartTimeframe;
  bars: Candle[];
  pair: ChartPair;
  regime: RegimeSeries;
  /** Bars 0..closed−1 are closed; `closed` is the forming bar (never a trigger). */
  closed: number;
}

export interface ScanInput extends ChartInput {
  /** The higher (direction) chart, when the module uses one. */
  htf?: ChartInput;
  /** First bar index searched for triggers. */
  from: number;
  /** Dollars, inside every entry (as in the Strict Trend engine). */
  spread: number;
}

export interface ModuleResult {
  candidates: Candidate[];
  zones: Zone[];
}

export interface StrategyModule {
  id: StrategyId;
  scan(input: ScanInput): ModuleResult;
}

/** A trigger in side space (a short is a long on the mirror image). */
export interface RawTrigger {
  strategy: StrategyId;
  variant: Variant;
  side: SetupSide;
  /** Trigger bar index. */
  i: number;
  /** The structure the stop sits beyond (side space); the buffer is subtracted here. */
  stopAnchor: number;
  /** Extra stop buffer in ATR (on top of the spread). */
  stopBufferAtr: number;
  /** The method's target (side space). Never stretched: if it doesn't pay 2:1, the setup is dropped later. */
  target: number;
  confirmations: Confirmation[];
  invalidation: string;
  explanation: string;
  sources: string[];
  /** Side-space zone, converted to real prices. */
  zone?: { low: number; high: number; label: string };
  management?: Partial<Management>;
  /** Override the fill (side space); default: the trigger close plus the spread. */
  fill?: number;
}

const DEFAULT_MANAGEMENT: Management = { breakEvenAtR: 1, partialShare: null, partialAtR: null, trailAtr: null };

const round2 = (n: number) => Math.round(n * 100) / 100;
const real = (side: SetupSide, v: number) => (side === "long" ? v : -v);

/**
 * The standardized setup for a trigger, or null when the stop isn't below the fill (non-positive
 * risk). Reward-to-risk is reported as is; the validator (validate.ts) applies the minimum.
 */
export function priceTrigger(t: RawTrigger, input: ChartInput, spread: number): StrategySetup | null {
  const x = input.pair[t.side];
  const bar = x.b[t.i];
  const atr = x.atr[t.i];
  if (!(atr > 0)) return null;
  const fill = t.fill ?? bar.close + spread;
  const stop = t.stopAnchor - (spread + t.stopBufferAtr * atr);
  const risk = fill - stop;
  const reward = t.target - fill;
  if (!(risk > 0) || !Number.isFinite(reward)) return null;
  const costs = COSTS.commission + COSTS.slippage;
  const regime: Regime = input.regime.regime[t.i] ?? "unclear";
  const barTime = input.bars[t.i].time;
  const z = t.zone && {
    low: round2(Math.min(real(t.side, t.zone.low), real(t.side, t.zone.high))),
    high: round2(Math.max(real(t.side, t.zone.low), real(t.side, t.zone.high))),
    label: t.zone.label,
  };
  return {
    id: `${t.strategy}:${input.tf}:${t.variant}:${t.side}:${barTime}`,
    strategy: t.strategy,
    name: STRATEGY_NAMES[t.strategy],
    variant: t.variant,
    side: t.side,
    direction: t.side === "long" ? "BUY" : "SELL",
    regime,
    regimeDir: input.regime.dir[t.i] ?? 0,
    regimeConfidence: confidenceAt(input.regime, t.i).level,
    tf: input.tf,
    triggeredAt: new Date((barTime + TIMEFRAME_SECONDS[input.tf]) * 1000).toISOString(),
    triggerBarTime: barTime,
    entry: round2(real(t.side, fill)),
    stopLoss: round2(real(t.side, stop)),
    takeProfit: round2(real(t.side, t.target)),
    risk: round2(risk),
    rewardToRisk: Math.round((reward / risk) * 100) / 100,
    netRewardToRisk: Math.round(((reward - costs) / (risk + costs)) * 100) / 100,
    atr: round2(atr),
    triggerBarRange: round2(bar.high - bar.low),
    confirmations: t.confirmations,
    invalidation: t.invalidation,
    explanation: t.explanation,
    sources: t.sources,
    ...(z ? { zone: z } : {}),
    management: { ...DEFAULT_MANAGEMENT, ...t.management },
  };
}

/**
 * Bars after the trigger, to the first that touches the stop or the target (the stop wins a tie),
 * in side space with the setup's own (unrounded) levels.
 */
export function track(b: Candle[], i: number, stop: number, target: number): { doneAt: number; outcome: "target" | "stop" | null } {
  for (let k = i + 1; k < b.length; k++) {
    if (b[k].low <= stop) return { doneAt: k, outcome: "stop" };
    if (b[k].high >= target) return { doneAt: k, outcome: "target" };
  }
  return { doneAt: Infinity, outcome: null };
}

/**
 * Where a fill sits in the range before bar i, in side space (0 = support, 1 = resistance): the
 * range detector's support / resistance (range-engine.ts findRange) when it finds one, else the
 * channel of the last RANGE_CHANNEL_BARS bars. Undefined without enough bars.
 */
export function rangePositionAt(b: Candle[], i: number, atr: number, fill: number): number | undefined {
  const range = findRange(b, i, atr);
  let lo = range?.support ?? Infinity;
  let hi = range?.resistance ?? -Infinity;
  if (!range) {
    if (i < RANGE_CHANNEL_BARS) return undefined;
    for (let k = i - RANGE_CHANNEL_BARS; k < i; k++) {
      lo = Math.min(lo, b[k].low);
      hi = Math.max(hi, b[k].high);
    }
  }
  if (!(hi > lo)) return undefined;
  return Math.round(Math.min(1, Math.max(0, (fill - lo) / (hi - lo))) * 100) / 100;
}

const RANGE_CHANNEL_BARS = 30;

/** Price a trigger and track it: the candidate, or null if it has no positive risk. */
export function candidateFrom(t: RawTrigger, input: ScanInput): Candidate | null {
  const priced = priceTrigger(t, input, input.spread);
  if (!priced) return null;
  const x = input.pair[t.side];
  const position = rangePositionAt(x.b, t.i, x.atr[t.i], t.fill ?? x.b[t.i].close + input.spread);
  const setup = position === undefined ? priced : { ...priced, rangePosition: position };
  const stop = t.stopAnchor - (input.spread + t.stopBufferAtr * x.atr[t.i]);
  const { doneAt, outcome } = track(x.b, t.i, stop, t.target);
  return { setup, index: t.i, doneAt, outcome };
}

export const SIDES: readonly SetupSide[] = ["long", "short"];
