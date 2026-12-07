/**
 * Access control for the signal, by tier (lib/tier/access.ts). Premium gets the full signal; Free
 * (signed out, or a free account) gets a preview built here on the server: the call, score and
 * evidence stay, every exact level and the per-timeframe gate readings go. Hiding them only in the
 * UI would still ship them to the browser. Free sees each setup's levels later, in the track record
 * (/api/track-record), once it closes or the delay passes.
 */
import type { FullSignal, PreviewSignal } from "../market-api";
import type { Confidence } from "./setups/types";

/** A range setup's checklist without its "room" reading, which is the live reward-to-risk ratio. */
const publicConfidence = (c: Confidence | undefined): Confidence | undefined =>
  c && { score: c.score, parts: c.parts.filter((p) => p.key !== "room") };

/**
 * A running setup without its levels (and without its R:R inside the range checklist).
 */
const info = <T extends { levels: unknown; confidence?: Confidence }>({ levels: _levels, confidence, ...rest }: T) => ({
  ...rest,
  ...(confidence ? { confidence: publicConfidence(confidence) } : {}),
});

/**
 * Free view. Removes every level of every setup (entry, stop loss, take profit, entry zones, the
 * range's support and resistance) and the per-timeframe gate readings (ADX, its slope, the trend and
 * the range on every chart): those are Premium. The market context (price, trend line, news) is public.
 */
export function toPreview(signal: FullSignal): PreviewSignal {
  // dataNote (why the backup data is used: bridge errors) is for signed-in users only.
  const { setups, dataNote: _note, live, ...rest } = signal;
  return {
    ...rest,
    access: "preview",
    // Live engine: the call, type, chart, score and alignment stay; levels and the level-bearing reasons go.
    ...(live
      ? {
          live: {
            spread: live.spread,
            setups: live.setups.map(({ id, tf, direction, setupType, confidence, mtfAlignment, triggeredAt, reasoning }) => ({ id, tf, direction, setupType, confidence, mtfAlignment, triggeredAt, ...(direction === "WAIT" ? { reasoning } : {}) })),
          },
        }
      : {}),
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
  };
}

/** Premium view: the signal as computed. */
export function toFullResponse(signal: FullSignal): FullSignal {
  return signal;
}
