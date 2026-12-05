// Paper execution on BID bars with an explicit cost model. This corrects the two accounting errors found in Phase 01
// for the research simulation (production is untouched):
//   - a long buys at the ask (bid + spread) and sells at the bid;
//   - a short sells at the bid and buys back at the ask, so its stop and target are tested against bid + spread.
// The published levels (entry, stop, target) stay exactly as the engine showed them; only the fill and the exit
// are simulated. Stop wins a tie. A setup still unresolved at the out-of-sample cut is "censored", never resolved
// with sealed bars.
import type { Candle } from "../../lib/types.ts";

export interface CostModel {
  spreadUsd: number;
  /** Adverse slippage per fill and per stop exit, in dollars. Limit (target) exits get none. */
  slippageUsd: number;
  fill: "trigger-close" | "next-open";
}

export interface Levels {
  side: "long" | "short";
  entry: number;
  stop: number;
  target: number;
}

export interface Result {
  outcome: "target" | "stop" | "open" | "censored" | "no-fill";
  fillPrice: number | null;
  exitPrice: number | null;
  /** Result in units of the risk the engine displayed (|entry - stop|). */
  r: number | null;
  barsHeld: number;
}

/** Simulate one setup whose trigger bar is `bars[i]`. `period` is the bar length in seconds. */
export function simulate(setup: Levels, bars: Candle[], i: number, cost: CostModel, opts: { period: number; cutSec?: number; horizon?: number }): Result {
  const none = (outcome: Result["outcome"], fillPrice: number | null = null): Result => ({ outcome, fillPrice, exitPrice: null, r: null, barsHeld: 0 });
  const next = bars[i + 1];
  const base = cost.fill === "next-open" ? next?.open : bars[i]?.close;
  if (base === undefined) return none("no-fill");
  const long = setup.side === "long";
  const fill = long ? base + cost.spreadUsd + cost.slippageUsd : base - cost.slippageUsd;
  // The fill must still be inside the trade: between stop and target on the right side.
  const inside = long ? fill > setup.stop && fill < setup.target : fill < setup.stop && fill > setup.target;
  if (!inside) return none("no-fill", fill);
  const risk = Math.abs(setup.entry - setup.stop);
  const horizon = opts.horizon ?? 400;
  const done = (outcome: "target" | "stop", exit: number, k: number): Result => ({ outcome, fillPrice: fill, exitPrice: exit, r: ((long ? exit - fill : fill - exit)) / risk, barsHeld: k - i });
  for (let k = i + 1; k < Math.min(bars.length, i + 1 + horizon); k++) {
    if (opts.cutSec !== undefined && bars[k].time + opts.period > opts.cutSec) return { outcome: "censored", fillPrice: fill, exitPrice: null, r: null, barsHeld: k - i };
    const b = bars[k];
    if (long) {
      if (b.low <= setup.stop) return done("stop", setup.stop - cost.slippageUsd, k);
      if (b.high >= setup.target) return done("target", setup.target, k);
    } else {
      if (b.high + cost.spreadUsd >= setup.stop) return done("stop", setup.stop + cost.slippageUsd, k);
      if (b.low + cost.spreadUsd <= setup.target) return done("target", setup.target, k);
    }
  }
  return { outcome: "open", fillPrice: fill, exitPrice: null, r: null, barsHeld: Math.min(bars.length - 1, i + horizon) - i };
}
