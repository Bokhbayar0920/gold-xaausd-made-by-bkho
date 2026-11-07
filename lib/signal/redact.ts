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
 */
export function toPreview(signal: FullSignal): PreviewSignal {
  const { plan, scenarios: _scenarios, preview, reasoning, score, technicals, market, access: _access, ...rest } = signal;
  // `brief` quotes levels and `holdHours` follows from them: both are replaced or dropped.
  const { entryZone: _zone, takeProfit: _tp, stopLoss: _sl, brief: _brief, holdHours: _hold, ...publicPlan } = plan;
  const byId = new Map(score.components.map((c) => [c.id as string, c]));

  return {
    ...rest,
    access: "preview",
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
      timeframe: "H1 swing",
      headline: preview?.headline ?? publicPlan.headline,
      rationale: preview?.rationale ?? "Sign in to see the entry zone, stop and targets.",
      brief: preview?.brief ?? { stage: "preview", points: [{ kind: "sign-in", hold: plan.recommendation === "hold" }] },
    },
    reasoning: {
      ...reasoning,
      summary: preview?.summary ?? "",
      sections: preview?.sections ?? [],
      flipConditions: preview?.flipConditions ?? [],
    },
  };
}
