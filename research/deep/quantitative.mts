// Deep Research Engine, P4: the Quantitative module. DESCRIPTIVE only. It reports how much data stands behind a statistic and how
// uncertain a co-movement figure is; it tests no hypothesis, fits nothing and runs no simulation. Approximations are labelled as such.
import { indexAsOf, num, type Prepared } from "./context.mts";
import { INTERMARKET_WINDOWS, commonIndices, pearson, returnPairs } from "./intermarket.mts";
import { iso, type Convention, type ModuleResult } from "./types.mts";

export const QUANT_CONVENTIONS: Convention[] = [
  { name: "Sample size is the number of independent observations behind a statistic", source: "Sample Size; Aronson ch. 4 pp. 186-215 (standard error shrinks with the square root of n), ch. 6 pp. 298-301", tag: "Evidence, method", evidence: "method only", use: "formula only" },
  { name: "Lag-1 autocorrelation r1 = sum((y_t - m)(y_t-1 - m)) / sum((y_t - m)^2)", source: "Autocorrelation; Hyndman and Athanasopoulos s. 2.8, pdf pp. 47-49", tag: "Evidence, method", evidence: "method only", use: "formula only" },
  { name: "Effective sample size n_eff = n (1 - rx ry) / (1 + rx ry), capped at n", source: "engine-defined approximation of the AR(1) variance inflation; no book in the vault gives it. The vault says only that ignored autocorrelation makes p-values too small (Autocorrelation; Hyndman and Athanasopoulos s. 9.1, pdf p. 364)", tag: "Interpretation", evidence: "none in the source", use: "descriptive label only" },
  { name: "Approximate 95% Fisher-z interval of a correlation, using n_eff", source: "Confidence Interval note (Aronson ch. 5 pp. 245-248 for what an interval is); the Fisher transform itself is engine-defined and not in the vault", tag: "Interpretation", evidence: "none in the source", use: "descriptive label only" },
  { name: "A blocked bootstrap is the proper interval for serially dependent data; it is NOT run here", source: "Autocorrelation and Confidence Interval notes; Hyndman and Athanasopoulos s. 11.4, pdf p. 451", tag: "Evidence, method", evidence: "method only", use: "descriptive label only" },
];

/** The evaluation standards of the vault notes, each with the state of THIS engine against it. */
export const QUANT_STANDARDS: Array<{ requirement: string; source: string; state: string }> = [
  { requirement: "The significance threshold is fixed before testing", source: "Hypothesis Testing; Aronson ch. 4 pp. 168-169, ch. 5 pp. 231-232", state: "not applicable: this engine tests no hypothesis" },
  { requirement: "Reserved data has one untouched use; reuse biases the evaluation", source: "Walk-Forward Validation; Aronson ch. 6 pp. 320-330; Davey ch. 5 pp. 47-52", state: "not available: the reserve is exposed, so no untouched holdout exists (see priorEvidence.status)" },
  { requirement: "Many rules tested: the statistic is the maximum of many means, so single-rule p-values overstate significance", source: "Data-Mining Bias; Hypothesis Testing; Aronson ch. 6 pp. 274-278", state: "relevant to every future hypothesis: the development data has already been used by the prior families listed in this report" },
  { requirement: "Serially dependent data needs a blocked bootstrap; naive intervals are too narrow", source: "Autocorrelation; Confidence Interval; Hyndman and Athanasopoulos s. 11.4", state: "not run: an approximate n_eff interval is reported instead, labelled as an approximation" },
  { requirement: "Walk-forward: fit on earlier data, evaluate on the next untouched interval", source: "Walk-Forward Validation; Davey ch. 13 pp. 117-126; Hyndman and Athanasopoulos s. 3.4", state: "not run: nothing is fitted" },
  { requirement: "Observations per rule drive the data-mining bias (possibly the most important factor)", source: "Data-Mining Bias; Sample Size; Aronson ch. 6 pp. 287-320", state: "reported: bars available per timeframe and pairs per window are in every snapshot" },
];

export interface CorrUncertainty {
  pairTf: string;
  window: number;
  pairs: number;
  corr: number | null;
  lag1Base: number | null;
  lag1Other: number | null;
  /** Approximation, see QUANT_CONVENTIONS. */
  nEffApprox: number | null;
  interval95Approx: [number, number] | null;
}

export interface QuantFacts {
  sampleCoverage: Record<string, { barsAvailable: number; firstBarUtc: string | null }>;
  correlationUncertainty: CorrUncertainty[];
}

const lag1 = (x: number[]): number | null => {
  const n = x.length;
  if (n < 10) return null;
  const m = x.reduce((s, v) => s + v, 0) / n;
  let den = 0;
  let nu = 0;
  for (let t = 0; t < n; t++) {
    den += (x[t] - m) ** 2;
    if (t > 0) nu += (x[t] - m) * (x[t - 1] - m);
  }
  return den > 0 ? nu / den : null;
};

export function quantitativeAt(xau: Record<string, Prepared>, pairs: Array<{ base: Prepared; other: Prepared }>, asOfEpoch: number): ModuleResult<QuantFacts> {
  const sampleCoverage: QuantFacts["sampleCoverage"] = {};
  for (const [tf, p] of Object.entries(xau)) {
    const i = indexAsOf(p.s, asOfEpoch);
    sampleCoverage[tf] = { barsAvailable: i + 1, firstBarUtc: p.s.candles.length ? iso(p.s.candles[0].time) : null };
  }
  const correlationUncertainty: CorrUncertainty[] = [];
  for (const { base, other } of pairs) {
    const ia = indexAsOf(base.s, asOfEpoch);
    const ib = indexAsOf(other.s, asOfEpoch);
    if (ia < 0 || ib < 0) continue;
    const common = commonIndices(base, other, ia, ib);
    for (const w of INTERMARKET_WINDOWS) {
      const end = common.length;
      const [x, y] = returnPairs(base, other, common, end - w, end);
      const n = x.length;
      const r = pearson(x, y);
      const rx = lag1(x);
      const ry = lag1(y);
      let nEff: number | null = null;
      let interval: [number, number] | null = null;
      if (rx !== null && ry !== null) {
        const prod = rx * ry;
        nEff = prod > -1 && prod < 1 ? Math.min(n, (n * (1 - prod)) / (1 + prod)) : null;
      }
      if (r !== null && nEff !== null && nEff > 3 && Math.abs(r) < 1) {
        const z = Math.atanh(r);
        const se = 1 / Math.sqrt(nEff - 3);
        interval = [num(Math.tanh(z - 1.96 * se), 4) as number, num(Math.tanh(z + 1.96 * se), 4) as number];
      }
      correlationUncertainty.push({ pairTf: base.s.tf, window: w, pairs: n, corr: num(r, 4), lag1Base: num(rx, 4), lag1Other: num(ry, 4), nEffApprox: num(nEff, 1), interval95Approx: interval });
    }
  }
  return {
    module: "quantitative",
    asOfUtc: iso(asOfEpoch),
    status: correlationUncertainty.length ? "partial" : "missing",
    facts: { sampleCoverage, correlationUncertainty },
    missing: ["no hypothesis is tested, so there is no p-value, no corrected significance and no walk-forward result", "blocked-bootstrap intervals are not computed", ...(correlationUncertainty.length ? [] : ["no intermarket pair had a closed bar at the as-of time"])],
    caveats: ["n_eff and the Fisher-z interval are approximations: returns are autocorrelated and heavy-tailed, so the interval is likely too narrow (Autocorrelation and Confidence Interval notes)", "a statistic over a window describes that window only"],
    conventions: QUANT_CONVENTIONS,
  };
}
