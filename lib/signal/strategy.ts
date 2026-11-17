/**
 * Which setup engine the dashboard shows:
 *   multi  Multi-regime engine (lib/signal/multi): trend, range, breakout and reversal strategies,
 *          chosen by market regime, with Strict Trend as one of its modules.
 *   trend  Strict Trend: lib/signal/setups/engine.ts. Trades only with a confirmed trend (ADX
 *          above 20 and rising), patterns from the four books.
 *   range  Active / Range-bound: lib/signal/setups/range-engine.ts. Trades bounces off support and
 *          resistance while the chart's ADX is below 20, filtered by a confidence checklist.
 * Without an explicit choice the server shows its PRIMARY engine (DECISION_ENGINE: "trend" for the
 * legacy engine, "multi" for the multi-regime engine).
 */
export type Strategy = "multi" | "trend" | "range";
export const STRATEGIES: readonly Strategy[] = ["multi", "trend", "range"];
/** The legacy default (what "no choice" meant before the engine switch existed). */
export const DEFAULT_STRATEGY: Strategy = "trend";
export const isStrategy = (x: unknown): x is Strategy => x === "multi" || x === "trend" || x === "range";
