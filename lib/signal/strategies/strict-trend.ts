/**
 * The 5 live Strict Trend patterns as backtest strategies: the live detectors (setups/detectors.ts)
 * behind the same gates, pricing and one-setup-per-pattern-and-side-at-a-time rule as engine.ts
 * scanTimeframe, over any span of history (the live engine searches its last 150 closed bars only).
 * Each pattern is scored as its own strategy. Read-only use of the live modules.
 */
import { TIMEFRAME_SECONDS } from "../../candles";
import { DETECTORS, type Ctx } from "../setups/detectors";
import { dmi, ema, mirror, sma } from "../setups/ta";
import type { SetupSide } from "../setups/types";
import { closedBars, directionChart, passesGates, priceSetup, trackOutcome } from "./gates";
import type { ScanInput, StrategySignal, StrictPattern } from "./types";

export function scanStrictTrend({ tf, bars, dirTf, dirBars, nowSec, spread, from = 30 }: ScanInput): StrategySignal[] {
  const period = TIMEFRAME_SECONDS[tf];
  const closed = closedBars(bars, period, nowSec);
  const dir = directionChart(dirBars, dirTf);
  const tradeAdx = dmi(bars).adx;
  const out: StrategySignal[] = [];
  for (const side of ["long", "short"] as SetupSide[]) {
    const b = side === "long" ? bars : mirror(bars);
    const closes = b.map((c) => c.close);
    const x: Ctx = {
      atr: dmi(b).atr,
      ema20: ema(closes, 20),
      sma10: sma(closes, 10),
      sma20: sma(closes, 20),
      sma50: sma(closes, 50),
      sma100: sma(closes, 100),
      sma200: sma(closes, 200),
    };
    const real = (v: number) => (side === "long" ? v : -v);
    const busyUntil = new Map<string, number>(); // pattern -> bar index its setup ended at
    for (let i = Math.max(30, from); i < closed; i++) {
      const closeTime = b[i].time + period;
      if (!passesGates(tf, side, i, closeTime, tradeAdx, b[i].close, x.ema20[i], x.atr[i], dir)) continue;
      for (const detect of DETECTORS) {
        const raw = detect(b, i, x);
        if (!raw) continue;
        if ((busyUntil.get(raw.pattern) ?? -1) >= i) continue;
        const priced = priceSetup(raw, b[i].close, x.atr[i], spread);
        if (!priced) continue;
        const { doneAt, outcome } = trackOutcome(b, i, priced.stop, priced.target);
        busyUntil.set(raw.pattern, doneAt ?? Infinity);
        out.push({
          // The live engine's setup id, so a backtest signal can be matched to a live one.
          id: `${tf}:${raw.pattern}:${side}:${bars[i].time}`,
          strategy: `strict:${raw.pattern as StrictPattern}`,
          tf,
          directionTf: dirTf,
          side,
          index: i,
          triggeredAt: new Date(closeTime * 1000).toISOString(),
          levels: { entry: real(priced.fill), stopLoss: real(priced.stop), takeProfit: real(priced.target), rewardToRisk: priced.rr },
          outcome,
          doneAt,
        });
      }
    }
  }
  return out;
}
