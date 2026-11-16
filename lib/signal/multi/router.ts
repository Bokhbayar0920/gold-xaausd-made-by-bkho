/**
 * Regime → strategy routing (config.ts ROUTING). A setup is eligible only if the regime of its own
 * chart, at its trigger bar, allows its strategy and variant:
 *   TRENDING     Strict Trend; FVG and liquidity-sweep continuation — only in the trend's direction
 *   RANGING      Mean Reversion; liquidity-sweep reversals at the range's edges
 *   BREAKOUT     Asian Range breakouts / retests; Volatility Expansion; FVG retests; Strict Trend's
 *                continuation patterns (Flag, Spike + High 1)
 *   HIGH VOL.    Strict Trend only, under stricter filters (validate.ts); no breakout chasing
 *   UNCLEAR      nothing: WAIT
 */
import type { ChartTimeframe } from "../../candles";
import { BREAKOUT_STRICT_PATTERNS, ROUTING } from "./config";
import type { Regime, StrategyId, StrategySetup } from "./types";

/** Null when routed; otherwise why not. */
export function routeRejection(s: StrategySetup): string | null {
  const allowed = ROUTING[s.regime]?.[s.strategy];
  if (!allowed) return `${s.name} isn't used in ${article(s.regime)} ${label(s.regime)} market (${s.tf}).`;
  if (!allowed.includes(s.variant)) return `${s.name} ${s.variant} setups aren't used in ${article(s.regime)} ${label(s.regime)} market (${s.tf}).`;
  if (s.regime === "trending" && (s.variant === "continuation" || s.variant === "trend")) {
    const want = s.side === "long" ? 1 : -1;
    if (s.regimeDir !== want) return `Against the ${s.tf} trend: a ${s.direction} in a ${s.regimeDir > 0 ? "rising" : "falling"} market.`;
  }
  if (s.regime === "breakout" && s.strategy === "strict-trend" && !(BREAKOUT_STRICT_PATTERNS as readonly string[]).includes(s.pattern ?? "")) {
    return `Only Strict Trend's continuation patterns (Flag, Spike + High 1) are used in a breakout / transition (${s.tf}).`;
  }
  return null;
}

/** Whether a strategy has any variant routed in this regime (for the dashboard's module states). */
export const routedIn = (strategy: StrategyId, regime: Regime) => (ROUTING[regime]?.[strategy]?.length ?? 0) > 0;

const article = (regime: Regime) => (regime === "unclear" ? "an" : "a");

export function label(regime: Regime): string {
  return { trending: "trending", ranging: "ranging", breakout: "breakout / transition", "high-volatility": "high-volatility", unclear: "unclear" }[regime];
}

export const TF_RANK: Record<ChartTimeframe, number> = { "1m": 0, "5m": 1, "15m": 2, "30m": 3, "1H": 4, "4H": 5, "1D": 6, "1W": 7 };
