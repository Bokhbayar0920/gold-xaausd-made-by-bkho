// The evaluation protocol, fixed BEFORE any outcome is computed. Every number here is a research assumption
// (developer-defined), not a book rule and not a production parameter. Changing one means a new protocol version.
export const PROTOCOL = {
  version: 1,
  /** The spread the production engine prices with by default (SETUP_RULES.spread); every ledger record is priced with it. */
  pinnedSpreadUsd: 0.3,
  /** Share of the eligible period, counted from the end, that is sealed as out-of-sample. */
  oosFraction: 0.15,
  /** The first poll of a replay (bars of history before it are the indicator warm-up). */
  warmupPolls: 250,
  /** Production alert freshness (lib/alerts.ts ALERT_WINDOW_MS = 20 min); a setup first seen later than this is not alertable. */
  alertWindowSec: 1200,
  /** Costs are a grid, never a single number: the demo feed cannot say what a real broker charged. */
  spreadGridUsd: [0.15, 0.3, 0.5, 1.0],
  slippageGridUsd: [0, 0.1, 0.25],
  fills: ["trigger-close", "next-open"],
  /** Only setups first seen the moment their trigger bar closed belong to the primary sample. */
  primarySample: "first-observed",
} as const;
