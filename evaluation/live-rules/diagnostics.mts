// Amendment 1 diagnostics (post-hoc, descriptive; see PROTOCOL.md): bracket-order exits, and a random-entry null benchmark.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/live-rules/diagnostics.mts
// Development history only (bars closed before the sealed-reserve cut). Offline simulation, not verified trading performance.
import { readFileSync, writeFileSync } from "node:fs";
import type { ChartTimeframe } from "../../lib/candles.ts";
import { loadSeries } from "../../research/src/feed.mts";
import { replay, summarize, type Config, type Summary, type Trade } from "./replay.mts";

const cut: number = JSON.parse(readFileSync(new URL("../../research/reports/oos-seal.json", import.meta.url), "utf8")).cutEpoch;
const START = Date.UTC(2010, 0, 1) / 1000;
const raw = { "1H": loadSeries("1H").candles, "4H": loadSeries("4H").candles, "1D": loadSeries("1D").candles, "1W": loadSeries("1W").candles };
const CHARTS: [ChartTimeframe, ChartTimeframe][] = [["1H", "4H"], ["4H", "1D"], ["1D", "1W"]];
const base = (id: string, o: Partial<Config>): Config => ({ id, dayBuffer: 0.2, cooldown: true, detectors: null, minAdx: 20, needStructure: false, bracketOnly: true, ...o });
const run = (c: Config, tf: ChartTimeframe, htf: ChartTimeframe, spread = 0.3): Trade[] =>
  replay(c, { tf, bars: raw[tf as "1H"], htfBars: raw[htf as "1H"], dayBars: raw["1D"], spread, endEpoch: cut }).filter((t) => t.time >= START);
const f = (v: number | null, d = 3) => (v === null ? "n/a" : v.toFixed(d));
const pct = (v: number | null) => (v === null ? "n/a" : (v * 100).toFixed(1) + "%");
const line = (label: string, s: Summary) => `${label.padEnd(18)} n=${String(s.n).padStart(5)} meanR=${f(s.meanR)} lo95=${f(s.lower95)} win=${pct(s.winRate)} stop=${pct(s.stopShare)} tgt=${pct(s.targetShare)} PF=${f(s.profitFactor, 2)} maxDD=${s.maxDrawdownR.toFixed(1)}R`;

const out: Record<string, unknown> = { _meta: { notice: "POST-HOC DIAGNOSTICS (Amendment 1). Offline simulation on demo-feed history. Descriptive only; nothing selected or tuned.", cutEpoch: cut } };

console.log("== bracket-order exits (plain SL/TP, no structure-close exit), pooled 1H+4H+1D, 2010-2024-05-12, spread 0.30");
const refs: Config[] = [
  base("A0", { dayBuffer: 0, cooldown: false }),
  base("A1", { dayBuffer: 0, cooldown: true }),
  base("B1", { cooldown: false }),
  base("B0", {}),
];
const bracket: Record<string, unknown> = {};
for (const c of refs) {
  const per = CHARTS.map(([tf, htf]) => run(c, tf, htf));
  const all = per.flat();
  bracket[c.id] = { ALL: summarize(all, 10000), "1H": summarize(per[0], 4000), "4H": summarize(per[1], 4000), "1D": summarize(per[2], 4000) };
  console.log(line(c.id + " ALL", summarize(all, 10000)));
  console.log(line(c.id + " 1H", summarize(per[0], 0)));
  console.log(line(c.id + " 4H", summarize(per[1], 0)));
  console.log(line(c.id + " 1D", summarize(per[2], 0)));
}
out.bracket = bracket;

console.log("\n== random-entry null vs the detectors (bracket exits, pooled over 1H/4H/1D), 200 seeds");
const nulls: Record<string, unknown> = {};
for (const ref of [refs[0], refs[3]]) {
  const engine = CHARTS.map(([tf, htf]) => run(ref, tf, htf));
  const engineAll = engine.flat();
  const eng = summarize(engineAll, 0);
  // Calibrate each chart's entry probability so the null trades about as often as the detectors do.
  const probs = CHARTS.map(([tf, htf], k) => {
    const probe = run({ ...ref, id: "probe", random: { seed: 1, prob: 0.02 } }, tf, htf).length || 1;
    return (0.02 * engine[k].length) / probe;
  });
  const means: number[] = [];
  const stops: number[] = [];
  for (let seed = 1; seed <= 200; seed++) {
    const t = CHARTS.flatMap(([tf, htf], k) => run({ ...ref, id: "null", random: { seed, prob: probs[k] } }, tf, htf));
    const s = summarize(t, 0);
    means.push(s.meanR!);
    stops.push(s.stopShare!);
  }
  means.sort((a, b) => a - b);
  const mean = means.reduce((a, b) => a + b, 0) / means.length;
  const p = means.filter((m) => m >= eng.meanR!).length / means.length;
  nulls[ref.id] = { engineMeanR: eng.meanR, engineN: eng.n, nullMeanR: mean, nullP05: means[10], nullP95: means[189], nullMeanStopShare: stops.reduce((a, b) => a + b, 0) / stops.length, pValueEngineAtLeastNull: p };
  console.log(`${ref.id}: detectors meanR=${f(eng.meanR)} (n=${eng.n}, stop ${pct(eng.stopShare)}) | random entries meanR mean=${f(mean)} [5%..95%: ${f(means[10])}..${f(means[189])}], stop ${pct(stops.reduce((a, b) => a + b, 0) / stops.length)} | share of random runs >= detectors: ${(p * 100).toFixed(1)}%`);
}
out.randomNull = nulls;
writeFileSync(new URL("../reports/live-rules-diagnostics.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log("\nwrote evaluation/reports/live-rules-diagnostics.json");
