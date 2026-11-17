/**
 * Regime → strategy routing (config.ts ROUTING). A setup is eligible only if the regime of its own
 * chart, at its trigger bar, allows its strategy and variant:
 *   TRENDING     Strict Trend; FVG and liquidity-sweep continuation; Volatility Expansion — only
 *                in the trend's direction
 *   RANGING      Mean Reversion (band rejection, divergence, false breakouts); liquidity-sweep
 *                reversals — only from the range's edges (validate.ts)
 *   BREAKOUT     Asian Range breakouts / retests; Volatility Expansion; FVG retests; Strict Trend's
 *                continuation patterns (Flag, Spike + High 1) — in the breakout's direction when known
 *   REVERSAL     Liquidity sweeps, FVG and Volatility Expansion in the NEW direction only
 *   HIGH VOL.    Strict Trend only, under stricter filters (validate.ts); no breakout chasing
 *   UNCLEAR      nothing: WAIT (PRE-SIGNALS may still be watched, early.ts)
 */
import type { ChartTimeframe } from "../../candles";
import { BREAKOUT_STRICT_PATTERNS, ROUTING } from "./config";
import type { Regime, StrategyId, StrategySetup } from "./types";

/** Null when routed; otherwise why not. */
export function routeRejection(s: StrategySetup): string | null {
  const allowed = ROUTING[s.regime]?.[s.strategy];
  if (!allowed) return `${s.name} isn't used in ${article(s.regime)} ${label(s.regime)} market (${s.tf}).`;
  if (!allowed.includes(s.variant)) return `${s.name} ${s.variant} setups aren't used in ${article(s.regime)} ${label(s.regime)} market (${s.tf}).`;
  const want = s.side === "long" ? 1 : -1;
  if (s.regime === "trending" && s.regimeDir !== want) return `Against the ${s.tf} trend: a ${s.direction} in a ${s.regimeDir > 0 ? "rising" : "falling"} market.`;
  if (s.regime === "reversal" && s.regimeDir !== want) {
    return `Against the ${s.tf} reversal: the structure broke ${s.regimeDir > 0 ? "up" : "down"}, this is a ${s.direction}.`;
  }
  if (s.regime === "breakout" && s.regimeDir !== 0 && s.regimeDir !== want) {
    return `Against the ${s.tf} breakout: price broke ${s.regimeDir > 0 ? "up" : "down"}, this is a ${s.direction}.`;
  }
  if (s.regime === "breakout" && s.strategy === "strict-trend" && !(BREAKOUT_STRICT_PATTERNS as readonly string[]).includes(s.pattern ?? "")) {
    return `Only Strict Trend's continuation patterns (Flag, Spike + High 1) are used in a breakout (${s.tf}).`;
  }
  return null;
}

/** Whether a strategy has any variant routed in this regime (for the dashboard's module states). */
export const routedIn = (strategy: StrategyId, regime: Regime) => (ROUTING[regime]?.[strategy]?.length ?? 0) > 0;

const article = (regime: Regime) => (regime === "unclear" ? "an" : "a");

export function label(regime: Regime): string {
  return { trending: "trending", ranging: "ranging", breakout: "breakout", reversal: "reversal / transition", "high-volatility": "high-volatility", unclear: "unclear" }[regime];
}

export const TF_RANK: Record<ChartTimeframe, number> = { "1m": 0, "5m": 1, "15m": 2, "30m": 3, "1H": 4, "4H": 5, "1D": 6, "1W": 7 };
