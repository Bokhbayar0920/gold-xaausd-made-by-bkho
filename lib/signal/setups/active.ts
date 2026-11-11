/**
 * Every setup running at once.
 *
 * evaluateSetups (engine.ts) and evaluateRangeSetups (range-engine.ts) report one active setup
 * per mode: the highest timeframe wins (then the most recent, or for ranges the best score) and
 * the others are dropped. So while an older setup was still open, a new one on another chart
 * was never shown or alerted until the old one reached its stop or target.
 *
 * This lists all of them, with the engines' own scans (scanTimeframe / scanRangeTimeframe: the
 * same detectors, gates, levels and reward-at-least-twice-the-risk rule), best first in the same
 * order, so the first one is the engine's `setup`. engine.ts and range-engine.ts are unchanged.
 * The one rule kept: a pattern doesn't trigger again on the same side while its own setup is open
 * (the same flag would otherwise "trigger" on every bar).
 */
import { TIMEFRAME_SECONDS } from "../../candles";
import type { Strategy } from "../strategy";
import { DIRECTION_TIMEFRAME, SETUP_RULES, TRADE_TIMEFRAMES, scanTimeframe, type SetupInput } from "./engine";
import { scanRangeTimeframe } from "./range-engine";
import type { ActiveSetup } from "./types";

/** At most this many running setups are reported (the highest timeframes first). */
export const MAX_ACTIVE = 10;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function activeSetups(
  { mode, bars, now, shift = 0, spread = SETUP_RULES.spread }: SetupInput,
  strategy: Strategy = "trend",
): ActiveSetup[] {
  const nowSec = Math.floor(now.getTime() / 1000);
  const running: ActiveSetup[] = [];
  for (const tf of TRADE_TIMEFRAMES[mode]) {
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    const b = bars[tf];
    const d = bars[dirTf];
    if (!b?.length || !d?.length) continue;
    const { candidates } = (strategy === "range" ? scanRangeTimeframe : scanTimeframe)(tf, b, dirTf, d, nowSec, spread);
    for (const c of candidates) if (c.outcome === null) running.push(c.setup);
  }
  // The engines' order (a stable sort, so ties keep their scan order, as in the engines).
  running.sort(
    (a, b) =>
      TIMEFRAME_SECONDS[b.tf] - TIMEFRAME_SECONDS[a.tf] ||
      (strategy === "range" ? (b.confidence?.score ?? 0) - (a.confidence?.score ?? 0) : 0) ||
      Date.parse(b.triggeredAt) - Date.parse(a.triggeredAt),
  );
  return running.slice(0, MAX_ACTIVE).map((s) => ({
    ...s,
    levels: {
      entry: round2(s.levels.entry + shift),
      stopLoss: round2(s.levels.stopLoss + shift),
      takeProfit: round2(s.levels.takeProfit + shift),
      rewardToRisk: Math.round(s.levels.rewardToRisk * 100) / 100,
    },
  }));
}
