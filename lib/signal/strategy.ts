/**
 * Which setup engine the dashboard uses:
 *   trend  Strict Trend (default): lib/signal/setups/engine.ts. Trades only with a
 *          confirmed trend (ADX above 20 and rising), patterns from the four books.
 *   range  Active / Range-bound: lib/signal/setups/range-engine.ts. Trades bounces off
 *          support and resistance while the chart's ADX is below 20, filtered by a
 *          confidence checklist.
 */
export type Strategy = "trend" | "range";
export const STRATEGIES: readonly Strategy[] = ["trend", "range"];
export const DEFAULT_STRATEGY: Strategy = "trend";
export const isStrategy = (x: unknown): x is Strategy => x === "trend" || x === "range";
