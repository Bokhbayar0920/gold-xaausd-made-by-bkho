// Paper execution, protocol v2 (see protocol2.mts for what changed against execution.mts, which is kept as it was).
// Prices are BID bars. A long buys at the ask (bid + spread) and sells at the bid; a short sells at the bid and buys
// back at the ask, so its stop and target are tested against bid + spread. Entries are market orders and always fill.
// The stop wins a tie inside a bar; a bar that OPENS beyond the stop exits at that open (a gap), never at the stored stop.
import type { Candle } from "../../lib/types.ts";

export interface CostModelV2 {
  spreadUsd: number;
  /** Adverse slippage per fill and per stop exit, dollars. Limit (target) exits get none. */
  slippageUsd: number;
  /** Round-turn commission, dollars per ounce, charged on every filled trade. */
  commissionUsd: number;
  fill: "trigger-close" | "next-open";
}

export interface Levels {
  side: "long" | "short";
  entry: number;
  stop: number;
  target: number;
}

export interface ResultV2 {
  outcome: "target" | "stop" | "open" | "censored" | "invalid";
  fillPrice: number | null;
  exitPrice: number | null;
  /** Net result in units of the displayed risk |entry - stop|, commission included. Null unless resolved. */
  r: number | null;
  /** Index of the bar that resolved the trade, and whether it resolved on a gap through the stop or target. */
  exitIndex: number | null;
  gap: boolean;
  /** Only for outcome "open": the net R if the trade were closed at the last bar's bid (long) or ask (short). Sensitivity only. */
  markR: number | null;
}

export function simulateV2(setup: Levels, bars: Candle[], i: number, cost: CostModelV2, opts: { period: number; cutSec?: number; horizon?: number }): ResultV2 {
  const blank = (outcome: ResultV2["outcome"], fillPrice: number | null = null): ResultV2 => ({ outcome, fillPrice, exitPrice: null, r: null, exitIndex: null, gap: false, markR: null });
  const risk = Math.abs(setup.entry - setup.stop);
  if (!(risk > 0) || !Number.isFinite(risk)) return blank("invalid");
  const { period, cutSec } = opts;
  const closesAfterCut = (b: Candle) => cutSec !== undefined && b.time + period > cutSec;

  const fi = cost.fill === "next-open" ? i + 1 : i;
  const fb = bars[fi];
  if (!fb || closesAfterCut(fb)) return blank("censored"); // the fill would need a bar that does not exist or lies in the sealed period

  const long = setup.side === "long";
  const base = cost.fill === "next-open" ? fb.open : fb.close;
  const fill = long ? base + cost.spreadUsd + cost.slippageUsd : base - cost.slippageUsd;
  const net = (gross: number) => (gross - cost.commissionUsd) / risk;
  const done = (outcome: "target" | "stop", exit: number, k: number, gap: boolean): ResultV2 => ({
    outcome,
    fillPrice: fill,
    exitPrice: exit,
    r: net(long ? exit - fill : fill - exit),
    exitIndex: k,
    gap,
    markR: null,
  });

  const horizon = opts.horizon ?? 400;
  const end = i + 1 + horizon;
  for (let k = i + 1; k < Math.min(bars.length, end); k++) {
    const b = bars[k];
    if (closesAfterCut(b)) return blank("censored", fill);
    if (long) {
      if (b.open <= setup.stop) return done("stop", b.open - cost.slippageUsd, k, true);
      if (b.open >= setup.target) return done("target", b.open, k, true);
      if (b.low <= setup.stop) return done("stop", setup.stop - cost.slippageUsd, k, false);
      if (b.high >= setup.target) return done("target", setup.target, k, false);
    } else {
      const askOpen = b.open + cost.spreadUsd;
      if (askOpen >= setup.stop) return done("stop", askOpen + cost.slippageUsd, k, true);
      if (askOpen <= setup.target) return done("target", askOpen, k, true);
      if (b.high + cost.spreadUsd >= setup.stop) return done("stop", setup.stop + cost.slippageUsd, k, false);
      if (b.low + cost.spreadUsd <= setup.target) return done("target", setup.target, k, false);
    }
  }
  if (bars.length < end) return blank("censored", fill); // the data ended before the trade did: not an outcome
  const last = bars[end - 1];
  const mark = long ? last.close : last.close + cost.spreadUsd;
  return { ...blank("open", fill), markR: net(long ? mark - fill : fill - mark) };
}
