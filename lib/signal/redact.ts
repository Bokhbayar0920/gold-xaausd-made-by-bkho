/**
 * Access control for the signal. Signed-out visitors get a preview built
 * here on the server: the call, score and evidence stay, every exact level
 * goes. Hiding levels only in the UI would still ship them to the browser.
 */
import type { FullSignal, PreviewSignal } from "../market-api";

/** Signed-in view: everything except the preview text it doesn't need. */
export function toFullResponse(signal: FullSignal): FullSignal {
  const { preview: _preview, ...rest } = signal;
  return rest;
}

/**
 * Signed-out view. Removes the levels themselves and everything the levels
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
 */
export function toPreview(signal: FullSignal): PreviewSignal {
  // dataNote (why the backup data is used: bridge errors) is for signed-in users only.
  const { plan, scenarios: _scenarios, preview, reasoning, score, technicals, market, access: _access, setups, dataNote: _note, ...rest } = signal;
  // `brief` quotes levels and `holdHours` follows from them: both are replaced or dropped.
  const { entryZone: _zone, takeProfit: _tp, stopLoss: _sl, brief: _brief, holdHours: _hold, analysis, ...publicPlan } = plan;
  const byId = new Map(score.components.map((c) => [c.id as string, c]));

  return {
    ...rest,
    access: "preview",
    // The call, pattern and timeframe stay; entry, stop and target go (for every running setup).
    // Pending setups keep what and when; the entry zone, stop, target and touch price go.
    // Range mode: the range's touches and width stay, its support and resistance prices go.
    setups: {
      ...setups,
      setup: setups.setup ? (({ levels: _levels, ...info }) => info)(setups.setup) : null,
      active: (setups.active ?? []).map(({ levels: _levels, ...info }) => info),
      allModes: setups.allModes && {
        active: setups.allModes.active.map(({ levels: _levels, ...info }) => info),
        pending: setups.allModes.pending.map(({ entryZone: _zone, levels: _levels, touch: _touch, ...info }) => info),
        gates: setups.allModes.gates.map((g) => (g.range ? { ...g, range: { ...g.range, support: null, resistance: null } } : g)),
      },
      pending: (setups.pending ?? []).map(({ entryZone: _zone, levels: _levels, touch: _touch, ...info }) => info),
      gates: setups.gates.map((g) => (g.range ? { ...g, range: { ...g.range, support: null, resistance: null } } : g)),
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
