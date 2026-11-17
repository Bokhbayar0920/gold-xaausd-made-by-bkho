/**
 * The existing Strict Trend engine as a module of the multi-strategy layer. It runs the engine's
 * own per-chart scan (lib/signal/setups/engine.ts scanTimeframe: the five detectors — Flag, Spike +
 * High 1, High 2 at EMA, False breakout, Perfect order — with their gates, guardrails, entries,
 * stops, targets, spread and 2:1 rule) and only re-shapes its output. Nothing about how Strict Trend
 * finds or prices a setup changes here; tests/multi-regression.test.mts checks that.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import { SETUP_NAMES } from "../../tier/access";
import { DIRECTION_TIMEFRAME, scanTimeframe } from "../setups/engine";

type EngineCandidate = ReturnType<typeof scanTimeframe>["candidates"][number];
import type { SetupPattern } from "../setups/types";
import { confidenceAt } from "./regime";
import { COSTS } from "./config";
import type { ChartInput, ScanInput, ModuleResult, StrategyModule } from "./setup";
import type { Candidate } from "./types";

export const STRICT_SOURCES: Partial<Record<SetupPattern, string[]>> = {
  flag: ["Murphy ch. 6 and Bulkowski ch. 21 / 34: flags and pennants"],
  "false-breakout": ["Lien ch. 9: filtering false breakouts"],
  "perfect-order": ["Lien ch. 9: perfect order"],
  "spike-high1": ["Brooks: spike and High 1, measured move"],
  "high2-ema": ["Brooks: High 2 pullback to the 20 EMA, leg 1 = leg 2"],
  "range-bounce": ["Murphy ch. 4, Brooks: trading ranges"],
};

/**
 * One engine setup in the standard format. `index` is its trigger bar in `input`'s bars (the engine may
 * have scanned a slice of them; the backtest does); `doneAt` / `outcome` are passed through.
 */
export function strictSetup(c: EngineCandidate, index: number, input: ChartInput, dirTf: ChartTimeframe): Candidate {
  const costs = COSTS.commission + COSTS.slippage;
  const s = c.setup;
  const { entry, stopLoss, takeProfit, rewardToRisk } = s.levels;
  const risk = Math.abs(entry - stopLoss);
  const reward = Math.abs(takeProfit - entry);
  const atr = input.pair[s.side].atr[index];
  return {
    index,
    doneAt: c.doneAt,
    outcome: c.outcome,
    setup: {
      // The engine's own id, prefixed: two patterns can trigger on the same bar.
      id: `strict-trend:${s.id}`,
      strategy: "strict-trend",
      name: `Strict Trend · ${SETUP_NAMES[s.pattern]}`,
      variant: "trend",
      pattern: s.pattern,
      side: s.side,
      direction: s.side === "long" ? "BUY" : "SELL",
      regime: input.regime.regime[index] ?? "unclear",
      regimeDir: input.regime.dir[index] ?? 0,
      regimeConfidence: confidenceAt(input.regime, index).level,
      tf: s.tf,
      triggeredAt: s.triggeredAt,
      triggerBarTime: input.bars[index].time,
      entry: Math.round(entry * 100) / 100,
      stopLoss: Math.round(stopLoss * 100) / 100,
      takeProfit: Math.round(takeProfit * 100) / 100,
      risk: Math.round(risk * 100) / 100,
      rewardToRisk: Math.round(rewardToRisk * 100) / 100,
      netRewardToRisk: Math.round(((reward - costs) / (risk + costs)) * 100) / 100,
      atr: Number.isFinite(atr) ? Math.round(atr * 100) / 100 : 0,
      triggerBarRange: Math.round((input.bars[index].high - input.bars[index].low) * 100) / 100,
      confirmations: [
        { key: `strict-dir:${dirTf}:${s.side}`, text: `${dirTf} trend: ADX above 25 and rising, the DI and 20-EMA agreeing (the engine's direction gate).` },
        { key: `strict-pattern:${s.id}`, text: `${SETUP_NAMES[s.pattern]} on ${s.tf}, ${input.tf} ADX above 22.` },
      ],
      invalidation: "The stop: the pattern's structure plus the spread and 0.1 ATR (the engine's rule).",
      explanation: `Strict Trend ${SETUP_NAMES[s.pattern]} on ${s.tf}, confirmed by the ${dirTf} trend.`,
      sources: STRICT_SOURCES[s.pattern] ?? [],
      management: { breakEvenAtR: null, partialShare: null, partialAtR: null, trailAtr: null },
    },
  };
}

export const strictTrendModule: StrategyModule = {
  id: "strict-trend",
  scan(input: ScanInput): ModuleResult {
    const dirTf = DIRECTION_TIMEFRAME[input.tf];
    if (!dirTf || !input.htf || input.htf.tf !== dirTf) return { candidates: [], zones: [] };
    const period = TIMEFRAME_SECONDS[input.tf];
    // The engine decides "closed" from the clock: the forming bar's open time is "now".
    const nowSec = input.closed < input.bars.length ? input.bars[input.closed].time : input.bars[input.bars.length - 1].time + period;
    const { candidates } = scanTimeframe(input.tf, input.bars, dirTf, input.htf.bars, nowSec, input.spread);
    return { candidates: candidates.filter((c) => c.index >= input.from).map((c) => strictSetup(c, c.index, input, dirTf)), zones: [] };
  },
};
