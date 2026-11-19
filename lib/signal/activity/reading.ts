import type { ActivityStat } from "./types";

/**
 * Fewer than 30 events: too few to judge. Otherwise a two-sided test against a coin flip: only a hit
 * rate more than 1.96 standard errors from 50% (about 95% confidence) reads as above / below random.
 */
export function reading(s: ActivityStat): "tooFew" | "noEdge" | "above" | "below" {
  if (s.sample < 30 || s.hitRate === null) return "tooFew";
  const z = (s.hitRate - 0.5) / Math.sqrt(0.25 / s.sample);
  if (Math.abs(z) < 1.96) return "noEdge";
  return z > 0 ? "above" : "below";
}
