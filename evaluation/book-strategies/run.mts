// Runs evaluation/book-strategies/PROTOCOL.md on development history only (bars closed before the sealed-reserve cut).
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/book-strategies/run.mts
// Offline simulation on demo-feed history: not verified trading performance. S3 is touched only for a strategy that passes the development gate.
import { writeFileSync } from "node:fs";
import type { Summary } from "../live-rules/replay.mts";
import { STRATEGIES } from "./strategies.mts";
import { ALPHA, asTrades as _a, CHARTS, cut, ctxs, HERE, inSeg, K, lowerAt, nullP, perfectOrderBookExit, protocolHash, runOne, sum } from "./common.mts";

const f3 = (v: number | null) => (v === null ? "  n/a " : v.toFixed(3));
const pct = (v: number | null) => (v === null ? " n/a" : (v * 100).toFixed(1) + "%");
const row = (label: string, s: Summary, extra = "") => `${label.padEnd(28)} n=${String(s.n).padStart(5)}  meanR=${f3(s.meanR)}  lo95=${f3(s.lower95)}  win=${pct(s.winRate)}  PF=${s.profitFactor === null ? " n/a" : s.profitFactor.toFixed(2)}  maxDD=${s.maxDrawdownR.toFixed(1)}R${extra}`;

console.log(`protocol sha256 ${protocolHash}\nalpha per strategy = 0.05/${K} = ${ALPHA.toFixed(5)}; development = 2010-2020 (S1+S2); S3 only for gate passers\n`);
const report: Record<string, unknown> = {
  _meta: {
    notice: "OFFLINE SIMULATION on demo-feed history (MetaQuotes-Demo XAUUSD bid). Not verified trading performance, not a live signal.",
    protocolSha256: protocolHash,
    cutEpoch: cut,
    segments: { S1: "2010-2016", S2: "2017-2020", S3: "2021-01-01..2024-05-12 (the sealed-reserve cut; the reserve itself is never read)" },
    spread: 0.3,
    alphaPerStrategy: ALPHA,
  },
};
const results: Record<string, unknown> = {};
let passers = 0;
for (const st of STRATEGIES) {
  const all = CHARTS.flatMap((tf) => runOne(ctxs[tf], st.detect, 0.3));
  const dev = all.filter((t) => inSeg(t, "DEV"));
  const s = sum(dev);
  const lowerBonf = lowerAt(dev, ALPHA);
  const nl = dev.length >= 2 ? nullP(dev, "DEV", 0.3) : { p: NaN, nullMean: NaN };
  const gate = s.n >= 100 && s.meanR !== null && s.meanR > 0 && lowerBonf !== null && lowerBonf > 0;
  console.log(`== ${st.id} ${st.label} (${st.source})`);
  console.log(row("DEV 2010-2020 pooled", s, `  lowerBonf=${f3(lowerBonf)}  nullMean=${f3(nl.nullMean)}  nullP=${nl.p.toFixed(3)}`));
  const perChart: Record<string, Summary> = {};
  for (const tf of CHARTS) {
    perChart[tf] = sum(dev.filter((t) => t.tf === tf));
    console.log(row(`  ${tf}`, perChart[tf]));
  }
  const perSeg = { S1: sum(all.filter((t) => inSeg(t, "S1"))), S2: sum(all.filter((t) => inSeg(t, "S2"))) };
  console.log(row("  S1 2010-2016", perSeg.S1));
  console.log(row("  S2 2017-2020", perSeg.S2));
  const perSide = { long: sum(dev.filter((t) => t.side === "long")), short: sum(dev.filter((t) => t.side === "short")) };
  console.log(row("  long only", perSide.long));
  console.log(row("  short only", perSide.short));
  const wide = sum(CHARTS.flatMap((tf) => runOne(ctxs[tf], st.detect, 0.6)).filter((t) => inSeg(t, "DEV")));
  console.log(row("  spread 0.60", wide));
  console.log(`  development gate (n>=100, meanR>0, lowerBonf>0): ${gate ? "PASS" : "FAIL"}`);
  const entry: Record<string, unknown> = { id: st.id, label: st.label, source: st.source, dev: s, lowerBonf, null: nl, perChart, perSeg, perSide, spread060: wide, gate: gate ? "PASS" : "FAIL" };
  if (gate) {
    passers++;
    const s3 = sum(all.filter((t) => inSeg(t, "S3")));
    const ok = s3.n >= 50 && s3.meanR !== null && s3.meanR > 0 && s3.lower95 !== null && s3.lower95 > 0;
    console.log(row("  S3 confirmation", s3), ok ? "  CONFIRMED" : "  NOT confirmed");
    entry.s3 = s3;
    entry.confirmed = ok;
  }
  results[st.id] = entry;
  console.log();
}
report.strategies = results;
report.gatePassers = passers;

console.log("== L3 with Lien's own exit (information only, not RR >= 2), development");
const l3 = CHARTS.flatMap((tf) => perfectOrderBookExit(ctxs[tf], 0.3)).filter((t) => inSeg(t, "DEV"));
const l3s = sum(l3);
console.log(row("L3 book exit DEV", l3s, `  lowerBonf=${f3(lowerAt(l3, ALPHA))}`));
report.perfectOrderBookExit = { dev: l3s, lowerBonf: lowerAt(l3, ALPHA), long: sum(l3.filter((t) => t.side === "long")), short: sum(l3.filter((t) => t.side === "short")) };

writeFileSync(new URL("../reports/book-strategies-results.json", HERE), JSON.stringify(report, null, 2) + "\n");
console.log("\nwrote evaluation/reports/book-strategies-results.json");
