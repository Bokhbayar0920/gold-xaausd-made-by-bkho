/**
 * Access control for the signal, by tier (lib/tier/access.ts). Premium gets the full signal; Free
 * (signed out, or a free account) gets a preview built here on the server: the call, score and
 * evidence stay, every exact level and the per-timeframe gate readings go. Hiding them only in the
 * UI would still ship them to the browser. Free sees each setup's levels later, in the track record
 * (/api/track-record), once it closes or the delay passes.
 */
import type { FullSignal, PreviewSignal } from "../market-api";
import type { MarketActivity, PreviewMarketActivity } from "./activity/types";
import type { MultiState, PreviewMultiState, PublicSetup, StrategySetup } from "./multi/types";
import type { Confidence } from "./setups/types";

/** A range setup's checklist without its "room" reading, which is the live reward-to-risk ratio. */
const publicConfidence = (c: Confidence | undefined): Confidence | undefined =>
  c && { score: c.score, parts: c.parts.filter((p) => p.key !== "room") };

/**
 * A running setup without its levels (and without its R:R inside the range checklist). The
 * multi-regime engine's detail (explanation, invalidation, confirmations, R state) is dropped whole:
 * its texts can quote prices.
 */
const info = <T extends { levels: unknown; confidence?: Confidence; multi?: unknown }>({ levels: _levels, confidence, multi: _multi, ...rest }: T) => ({
  ...rest,
  ...(confidence ? { confidence: publicConfidence(confidence) } : {}),
});

/** A multi-strategy setup with what fired and where, built field by field (no price can slip through). */
const publicSetup = (s: StrategySetup): PublicSetup => ({
  id: s.id,
  strategy: s.strategy,
  name: s.name,
  variant: s.variant,
  ...(s.pattern ? { pattern: s.pattern } : {}),
  side: s.side,
  direction: s.direction,
  regime: s.regime,
  tf: s.tf,
  triggeredAt: s.triggeredAt,
  confirmationCount: s.confirmations.length,
});

/**
 * The multi-strategy view for Free: regimes by name, module states, the decision's direction and
 * which strategy produced it. No entry, stop, target, R:R, zone or level prices, no confirmation
 * text and no per-timeframe readings (ADX, slopes...): those are the Premium breakdown.
 */
export function toPreviewMulti(m: MultiState): PreviewMultiState {
  return {
    status: m.status,
    ...(m.note ? { note: m.note } : {}),
    generatedAt: m.generatedAt,
    locked: true,
    primary: m.primary && { tf: m.primary.tf, regime: m.primary.regime, heldBars: m.primary.heldBars, data: m.primary.data },
    regimes: m.regimes.map((r) => ({ tf: r.tf, regime: r.regime, data: r.data })),
    modules: m.modules,
    zones: m.zones.map(({ low: _low, high: _high, ...z }) => z),
    decision: {
      verdict: m.decision.verdict,
      selected: m.decision.selected && publicSetup(m.decision.selected),
      supporting: m.decision.supporting.map(publicSetup),
      signals: m.decision.signals.map(publicSetup),
      rejectedCount: m.decision.rejected.length,
      conflict: m.decision.conflicts !== null,
      // The decision's reasons name strategies and charts, never prices.
      reasons: m.decision.reasons,
    },
    // PRE-SIGNALS: what's developing and where, built field by field (their trigger and invalidation
    // texts quote levels, and the evidence quotes prices: all Premium).
    watchlist: m.watchlist.map((e) => ({
      id: e.id,
      kind: e.kind,
      tf: e.tf,
      side: e.side,
      regime: e.regime,
      status: e.status,
      since: e.since,
      evidence: [],
      strategy: e.strategy,
      ...(e.confirmedBy ? { confirmedBy: e.confirmedBy } : {}),
    })),
    guard: { blocked: m.guard.blocked, reason: m.guard.reason },
    trackedCount: m.tracked.length,
    engine: m.engine,
    live: m.live,
  };
}

/** Market Activity for Free: what happened and when, built field by field (no levels, no lean, no texts with prices). */
export function toPreviewActivity(a: MarketActivity): PreviewMarketActivity {
  return {
    status: a.status,
    generatedAt: a.generatedAt,
    locked: true,
    events: a.events.map((e) => ({ id: e.id, kind: e.kind, tf: e.tf, detectedAt: e.detectedAt, status: e.status, statusAt: e.statusAt, merged: e.merged })),
    twoWay: a.twoWay.map(({ low: _low, high: _high, ...t }) => t),
    stats: a.stats,
    method: a.method,
  };
}

/** Premium view: everything except the preview text it doesn't need. */
export function toFullResponse(signal: FullSignal): FullSignal {
  const { preview: _preview, ...rest } = signal;
  return rest;
}

/**
 * Free view. Removes the levels themselves and everything the levels
 * are built from, so they can't be reconstructed:
 *   - entry zone, stop, targets and the scenario models
 *   - the support/resistance row (the swing the entry zone is anchored on)
 *   - moving-average prices (the 50-hour EMA can be the anchor)
 *   - the stop buffer in dollars, the expected hold time, and the 50-day
 *     EMA's price in the ticker trend line (it can be a target)
 *   - every section and condition that quotes a level
 *   - the agents' source ranges, the distance to the zone and the $ risk
 *   - the active setup's entry, stop loss and take profit, and the pending
 *     setups' entry zones and levels
 *   - the per-timeframe gate readings (ADX, its slope, the trend and the range on every
 *     chart): the timeframe breakdown is Premium
 */
export function toPreview(signal: FullSignal): PreviewSignal {
  // dataNote (why the backup data is used: bridge errors) is for signed-in users only.
  const { plan, scenarios: _scenarios, preview, reasoning, score, technicals, market, access: _access, setups, dataNote: _note, multi, activity, ...rest } = signal;
  // `brief` quotes levels and `holdHours` follows from them: both are replaced or dropped.
  const { entryZone: _zone, takeProfit: _tp, stopLoss: _sl, brief: _brief, holdHours: _hold, analysis, ...publicPlan } = plan;
  const byId = new Map(score.components.map((c) => [c.id as string, c]));

  return {
    ...rest,
    access: "preview",
    ...(multi ? { multi: toPreviewMulti(multi) } : {}),
    ...(activity ? { activity: toPreviewActivity(activity) } : {}),
    // The call, pattern and timeframe stay; entry, stop and target go (for every running setup).
    // Pending setups keep what and when; the entry zone, stop, target and touch price go.
    // Range mode: the range's touches and width stay, its support and resistance prices go.
    setups: {
      ...setups,
      setup: setups.setup ? info(setups.setup) : null,
      active: (setups.active ?? []).map(info),
      allModes: setups.allModes && {
        active: setups.allModes.active.map(info),
        pending: setups.allModes.pending.map(({ entryZone: _zone, touch: _touch, ...p }) => info(p)),
        gates: [],
      },
      pending: (setups.pending ?? []).map(({ entryZone: _zone, touch: _touch, ...p }) => info(p)),
      gates: [],
      gatesLocked: true,
    },
    market: {
      ...market,
      trend: {
        ...market.trend,
        summary: preview?.trendSummary ?? market.trend.label,
        // The EMA's side stays; its price (a target candidate) goes.
        ema50: market.trend.ema50 ? { side: market.trend.ema50.side } : undefined,
      },
    },
    score: {
      ...score,
      components: score.components.map(({ publicReading, publicSentence, ...c }) => ({
        ...c,
        reading: publicReading ?? c.reading,
        sentence: publicSentence ?? c.sentence,
      })),
    },
    technicals: technicals
      .filter((t) => t.id !== "sr")
      .map((t) => {
        const c = byId.get(t.id);
        if (c) return { ...t, value: c.publicReading ?? t.value, detail: c.publicSentence ?? t.detail };
        if (t.id === "atr") {
          return {
            ...t,
            detail: "Gold's average daily range. Stops sit a share of this beyond structure, so ordinary noise doesn't trigger them.",
          };
        }
        return t;
      }),
    plan: {
      ...publicPlan,
      // The mode and timeframe stay; the hold time (derived from the levels) goes.
      timeframe: `${{ scalp: "Scalp", day: "Day trade", swing: "Swing" }[signal.mode]} (${analysis.technical.entryTf})`,
      headline: preview?.headline ?? publicPlan.headline,
      rationale: preview?.rationale ?? "Sign in to see the entry zone, stop and targets.",
      brief: preview?.brief ?? { stage: "preview", points: [{ kind: "sign-in", hold: plan.recommendation === "hold" }] },
      // The agents' reasoning stays (what the zone is built on, the macro view, the ratios);
      // every price and dollar distance goes.
      analysis: {
        technical: {
          entryTf: analysis.technical.entryTf,
          // Kind, timeframe and when, never the price range.
          sources: analysis.technical.sources.map(({ low: _low, high: _high, ...rest }) => rest),
          confluence: analysis.technical.confluence,
          position: analysis.technical.position,
        },
        fundamental: analysis.fundamental,
        // No riskPerOz and no sizing: a lot size with its risk % reveals the stop distance.
        risk: { rrZone: analysis.risk.rrZone, rrNow: analysis.risk.rrNow, minRR: analysis.risk.minRR },
      },
    },
    reasoning: {
      ...reasoning,
      summary: preview?.summary ?? "",
      sections: preview?.sections ?? [],
      flipConditions: preview?.flipConditions ?? [],
    },
  };
}
