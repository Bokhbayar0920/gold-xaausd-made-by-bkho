/**
 * The multi-regime engine as the dashboard's headline: its open signals (book.ts) in the same
 * SetupState shape the Strict Trend and Range engines answer with, so the verdict panel, Active
 * trades, the position calculator, the chart levels and the alerts work unchanged.
 *
 * A Strict Trend signal keeps the engine's own id and pattern (so an alert for it is the same alert,
 * de-duplicated, as in legacy mode); the other modules use their strategy as the pattern.
 */
import { DIRECTION_TIMEFRAME } from "../setups/engine";
import type { ActiveSetup, SetupPattern, SetupState } from "../setups/types";
import { qualityTier } from "./decide";
import type { MultiState, StrategySetup, TrackedTrade } from "./types";

const STRICT_PREFIX = "strict-trend:";

/** The id an alert / the dashboard uses for a multi-engine setup. */
export const headlineId = (s: StrategySetup) => (s.strategy === "strict-trend" && s.id.startsWith(STRICT_PREFIX) ? s.id.slice(STRICT_PREFIX.length) : s.id);

export function toActiveSetup(s: StrategySetup, state?: TrackedTrade): ActiveSetup {
  const pattern: SetupPattern = s.strategy === "strict-trend" ? (s.pattern ?? "flag") : s.strategy;
  return {
    id: headlineId(s),
    side: s.side,
    tf: s.tf,
    directionTf: DIRECTION_TIMEFRAME[s.tf] ?? s.tf,
    pattern,
    triggeredAt: s.triggeredAt,
    levels: { entry: s.entry, stopLoss: s.stopLoss, takeProfit: s.takeProfit, rewardToRisk: s.rewardToRisk },
    multi: {
      strategy: s.strategy,
      name: s.name,
      variant: s.variant,
      regime: s.regime,
      ...(s.regimeConfidence ? { regimeConfidence: s.regimeConfidence } : {}),
      quality: qualityTier(s).tier,
      explanation: s.explanation,
      invalidation: s.invalidation,
      confirmations: s.confirmations.map((c) => c.text),
      state: state
        ? {
            currentR: state.currentR,
            maxR: state.maxR,
            breakEven: state.breakEven,
            trailStop: state.trailStop,
            ...(state.stop !== undefined ? { stop: state.stop, phase: state.phase, advice: state.advice ?? null } : {}),
          }
        : null,
    },
  };
}

/** The engine's open signals as the headline SetupState (best first: the verdict's setup). */
export function multiSetupState(m: MultiState, spread: number): SetupState {
  const active = m.tracked.map((t) => toActiveSetup(m.decision.selected?.id === t.setup.id ? m.decision.selected : t.setup, t));
  return {
    strategy: "multi",
    status: m.decision.verdict === "WAIT" || !active.length ? "wait" : "active",
    setup: m.decision.verdict === "WAIT" ? null : (active[0] ?? null),
    active,
    allModes: { active, pending: [], gates: [] },
    pending: [],
    closed: [],
    gates: [],
    spread,
  };
}
