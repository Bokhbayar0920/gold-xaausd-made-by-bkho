// Evaluation protocol v2 (Phase 03). Written and frozen (research/reports/protocol-v2.json) BEFORE any outcome is computed.
// Protocol v1 (protocol.mts, execution.mts) and every Phase 02 artifact stay byte-for-byte as they were; v2 only adds
// what the Phase 03 audit found missing or wrong. Every number is a developer-defined research assumption, not a book
// rule and not a production parameter. Changing one means protocol version 3.
export const PROTOCOL_V2 = {
  version: 2,
  supersedes: 1,
  corrections: {
    commission: "v1 had no commission term. v2 charges a round-turn commission in dollars per ounce, always as a grid that includes zero (a spread-only account) and one ECN-style value.",
    gapBeyondStop: "v1 exited a stop at the stored stop price (less slippage) even when a bar OPENED beyond it. v2 exits at the open (bid for a long, ask for a short) when the bar gaps through the stop, so a gap loss can exceed 1R.",
    gapBeyondTarget: "v1 exited at the target price when a bar opened beyond it. v2 fills a limit exit at the open when the open is better than the target (a long sells at the bid open, a short buys at the ask open).",
    marketFill: "v1 treated a next-open fill that gapped past the stop or the target as 'no-fill'. That silently removed gap losers and gap winners from the sample (selection). v2 treats entries as market orders that always fill; a fill already beyond the stop is stopped out on that bar at its open.",
    boundary: "v1 let a next-open fill read a bar that closes after the seal cut, and called a setup whose series ended 'open' instead of censored. v2 censors a setup whose fill bar closes after the cut or does not exist, and any setup whose bars run out before it resolves.",
    unresolved: "'open' now means only: still unresolved after the horizon, with data available. It is reported with a mark-to-market sensitivity and never counted as a win or a loss in the headline.",
  },
  /** Costs are a grid: a demo feed cannot say what a real broker charges. Spread and slippage as in v1; commission is new. */
  spreadGridUsd: [0.15, 0.3, 0.5, 1.0],
  slippageGridUsd: [0, 0.1, 0.25],
  /** Round-turn commission, dollars per ounce. 0.07 = USD 7 per 100-oz lot, a typical raw-spread gold account. Unverified. */
  commissionGridUsd: [0, 0.07],
  fills: ["trigger-close", "next-open"],
  /** The one scenario quoted as the headline, chosen before any outcome: a market order at the next bar's open, with spread, slippage and commission. */
  headline: { spreadUsd: 0.3, slippageUsd: 0.1, commissionUsd: 0.07, fill: "next-open" },
  horizonBars: 400,
  /** Below this many resolved trades a cell gets counts and a distribution only: no ranking and no inference. */
  minResolvedForInference: 30,
  bootstrap: { reps: 2000, seed: 20261205, resampling: "whole UTC calendar weeks of the trigger bar (a week is the unit, not a trade)", interval: "95% percentile" },
  evaluation: {
    segment: "development",
    sample: "first-observed",
    kinds: ["trend", "range"],
    charts: ["1H", "30m", "15m"],
    notEvaluated: "1m and 5m (no development data) and every sealed-period outcome",
    pooling: "none: charts overlap in time and are never summed or averaged together",
  },
} as const;
