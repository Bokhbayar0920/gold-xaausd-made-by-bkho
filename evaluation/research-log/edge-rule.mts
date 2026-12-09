// The standing EDGE RULE (user, 2026-12-09): applied to EVERY strategy test, always. Pure function, no I/O.
// A strategy is only a CANDIDATE (never "proven") when ALL of these hold on the data it was screened on:
//   1. coin flip: one-sided p <= 0.05 against random-entry versions (p > 0.05 = DISCARD, permanent: same rule as log.mts)
//   2. n >= 200 trades
//   3. mean net R > 0 and the lower 95% bound of its CI > 0
//   4. mean net R > 0 in BOTH halves (earlier / later) of the screening data
//   5. multiple testing: p <= 0.05 / (total variants ever tried), which needs at least 2 * total / 0.05 random versions,
//      because with s versions the smallest possible p is 1 / (s + 1)
// A CANDIDATE still needs a forward test on data nobody has looked at.
export const EDGE_ALPHA = 0.05;
export const EDGE_MIN_N = 200;

export interface EdgeInput {
  n: number;
  avgR: number;
  ci95: { lo: number; hi: number };
  /** mean net R in the earlier and the later half of the screening data */
  halves: readonly [number, number];
  nullP: number;
  sims: number;
  /** every XAUUSD variant ever tried, including this one (research log total) */
  totalVariants: number;
}
export type EdgeVerdict = "DISCARD" | "FAIL" | "INCONCLUSIVE" | "CANDIDATE";
export interface EdgeResult {
  verdict: EdgeVerdict;
  failed: string[];
  bonferroniAlpha: number;
  simsNeeded: number;
}

export const bonferroniAlpha = (total: number) => EDGE_ALPHA / Math.max(1, total);
export const simsNeeded = (total: number) => Math.ceil((2 * Math.max(1, total)) / EDGE_ALPHA);

export function edgeVerdict(i: EdgeInput): EdgeResult {
  const bonf = bonferroniAlpha(i.totalVariants), need = simsNeeded(i.totalVariants);
  const base = { bonferroniAlpha: bonf, simsNeeded: need };
  if (!(i.nullP <= EDGE_ALPHA)) return { verdict: "DISCARD", failed: [`coin flip p ${i.nullP.toFixed(3)} > ${EDGE_ALPHA}`], ...base };
  const failed: string[] = [];
  if (i.n < EDGE_MIN_N) failed.push(`n ${i.n} < ${EDGE_MIN_N}`);
  if (!(i.avgR > 0)) failed.push(`mean net R ${i.avgR.toFixed(3)} is not > 0`);
  if (!(i.ci95.lo > 0)) failed.push(`lower 95% bound ${i.ci95.lo.toFixed(3)} is not > 0`);
  if (!(i.halves[0] > 0 && i.halves[1] > 0)) failed.push(`not positive in both halves (${i.halves[0].toFixed(3)}, ${i.halves[1].toFixed(3)})`);
  if (failed.length > 0) return { verdict: "FAIL", failed, ...base };
  if (i.sims < need) return { verdict: "INCONCLUSIVE", failed: [`only ${i.sims} random versions; ${need} are needed to resolve the Bonferroni bar p <= ${bonf.toFixed(5)} for ${i.totalVariants} variants`], ...base };
  if (!(i.nullP <= bonf)) return { verdict: "FAIL", failed: [`p ${i.nullP.toFixed(4)} does not clear the Bonferroni bar ${bonf.toFixed(5)} for ${i.totalVariants} variants`], ...base };
  return { verdict: "CANDIDATE", failed: [], ...base };
}
