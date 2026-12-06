// Prespecified Phase 11.1 descriptive metrics; see docs/research/phase-11-1-context-evaluation.md.
import { loadHistoricalReplay, historicalFrame } from "./historical-replay-view.mts";

const steps = [0, 99, 199, 299, 399];
const names = {
  technical: ["log-return-sd", "mean-range-over-close", "autocorrelation-lag1", "gaps-in-window"],
  fundamental: ["DFII10", "CPIAUCSL", "PAYEMS", "FOMC-target-range"],
  sentiment: ["CMX-gold-open-interest", "CMX-gold-managed-money-long", "CMX-gold-managed-money-short", "CMX-gold-managed-money-spreading"],
  intermarket: ["DTWEXBGS"],
};
const data = loadHistoricalReplay();
const median = (a: number[]) => { const sorted = [...a].sort((x, y) => x - y); return sorted.length ? (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2 : null; };
const results = steps.map((step) => {
  const frame = historicalFrame(data, step);
  let technical = 0, external = 0, traced = 0, missing = 0, violations = 0;
  const ages: number[] = [];
  for (const [category, keys] of Object.entries(names)) for (const name of keys) {
    const row = frame.categories[category].find((item) => item.name === name);
    if (!row) throw new Error(`Missing declared slot ${category}/${name}`);
    if (row.status === "missing") { missing++; continue; }
    if (row.value === null || row.value === undefined || !row.source || !row.observedAt || !row.availableAt) throw new Error(`Incomplete source ${name}`);
    const clock = Date.parse(frame.clock), observed = Date.parse(row.observedAt), available = Date.parse(row.availableAt);
    if (observed > clock || available > clock) violations++;
    traced++;
    if (category === "technical") technical++;
    else { external++; ages.push((clock - observed) / 3600000); }
  }
  if (technical + external + missing !== 13) throw new Error("Slot count mismatch");
  return { step, clock: frame.clock, technical, external, integratedAvailable: technical + external, integratedMissing: missing, technicalOnlyAvailable: technical, technicalOnlyMissing: 13 - technical, traced, violations, externalAgeMedianHours: median(ages), externalAgesHours: ages };
});
const ages = results.flatMap((r) => r.externalAgesHours);
console.log(JSON.stringify({ results: results.map(({ externalAgesHours, ...r }) => r), totals: { integratedAvailable: results.reduce((n, r) => n + r.integratedAvailable, 0), technicalOnlyAvailable: results.reduce((n, r) => n + r.technicalOnlyAvailable, 0), integratedMissing: results.reduce((n, r) => n + r.integratedMissing, 0), technicalOnlyMissing: results.reduce((n, r) => n + r.technicalOnlyMissing, 0), traced: results.reduce((n, r) => n + r.traced, 0), violations: results.reduce((n, r) => n + r.violations, 0), externalAgeMedianHours: median(ages), externalAgeCount: ages.length } }, null, 2));
