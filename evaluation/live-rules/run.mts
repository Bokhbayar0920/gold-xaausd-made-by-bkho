// Runs the protocol in evaluation/live-rules/PROTOCOL.md on development history only (bars closed before the sealed-reserve cut).
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/live-rules/run.mts
// Offline simulation on demo-feed history: not verified trading performance. The stages below are the protocol's order:
// reference configs on every segment (no selection), the family on S1 only, then S2 and S3 only for the config that earns them.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import type { ChartTimeframe } from "../../lib/candles.ts";
import { loadSeries } from "../../research/src/feed.mts";
import { replay, summarize, type Config, type Summary, type Trade } from "./replay.mts";

const HERE = new URL("./", import.meta.url);
const cut: number = JSON.parse(readFileSync(new URL("../../research/reports/oos-seal.json", import.meta.url), "utf8")).cutEpoch;
const protocolHash = createHash("sha256").update(readFileSync(new URL("PROTOCOL.md", HERE))).digest("hex");

const utc = (y: number, m = 0, d = 1) => Date.UTC(y, m, d) / 1000;
const SEG = { S1: [utc(2010), utc(2017)], S2: [utc(2017), utc(2021)], S3: [utc(2021), cut + 1] } as const;
type Seg = keyof typeof SEG | "ALL";
const inSeg = (t: Trade, s: Seg) => (s === "ALL" ? t.time >= SEG.S1[0] && t.time < SEG.S3[1] : t.time >= SEG[s][0] && t.time < SEG[s][1]);

const CHARTS: [ChartTimeframe, ChartTimeframe][] = [["1H", "4H"], ["4H", "1D"], ["1D", "1W"]];
const raw = { H1: loadSeries("1H").candles, H4: loadSeries("4H").candles, D1: loadSeries("1D").candles, W1: loadSeries("1W").candles };
const barsOf = (tf: ChartTimeframe) => ({ "1H": raw.H1, "4H": raw.H4, "1D": raw.D1, "1W": raw.W1 } as Record<string, typeof raw.H1>)[tf];

const cfg = (id: string, o: Partial<Config> = {}): Config => ({ id, dayBuffer: 0.2, cooldown: true, detectors: null, minAdx: 20, needStructure: false, ...o });
const REFERENCE: Config[] = [
  cfg("A0", { dayBuffer: 0, cooldown: false }),
  cfg("A1", { dayBuffer: 0, cooldown: true }),
  cfg("B1", { dayBuffer: 0.2, cooldown: false }),
  cfg("B0"),
];
const DET = { all: null, pullback: ["trend-pullback"], sweep: ["liquidity-sweep"], compression: ["compression-breakout"] } as const;
const FAMILY: Config[] = [];
for (const [dn, d] of Object.entries(DET)) for (const adx of [20, 25] as const) for (const st of [false, true]) {
  FAMILY.push(cfg(`F:${dn}:adx${adx}:${st ? "struct" : "any"}`, { detectors: d ? [...d] : null, minAdx: adx, needStructure: st }));
}
if (REFERENCE.length + FAMILY.length - 1 !== 19) throw new Error("the protocol fixes 19 configs (B0 is also family member 'all/20/any')");

const cache = new Map<string, Trade[]>();
function trades(c: Config, spread = 0.3): Record<ChartTimeframe | "ALL", Trade[]> {
  const key = `${c.id}|${spread}`;
  const out: Record<string, Trade[]> = {};
  for (const [tf, htf] of CHARTS) {
    const k = `${key}|${tf}`;
    if (!cache.has(k)) cache.set(k, replay(c, { tf, bars: barsOf(tf), htfBars: barsOf(htf), dayBars: raw.D1, spread, endEpoch: cut }));
    out[tf] = cache.get(k)!;
  }
  out.ALL = Object.values(out).flat();
  return out as Record<ChartTimeframe | "ALL", Trade[]>;
}
const sum = (ts: Trade[], s: Seg) => summarize(ts.filter((t) => inSeg(t, s)), 10000);
const f = (v: number | null, d = 3) => (v === null ? "  n/a " : v.toFixed(d));
const pct = (v: number | null) => (v === null ? " n/a" : (v * 100).toFixed(1) + "%");
const row = (label: string, s: Summary) => `${label.padEnd(26)} n=${String(s.n).padStart(5)}  meanR=${f(s.meanR)}  lo95=${f(s.lower95)}  win=${pct(s.winRate)}  stop=${pct(s.stopShare)}  tgt=${pct(s.targetShare)}  inval=${pct(s.invalidationShare)}  PF=${f(s.profitFactor, 2)}  maxDD=${s.maxDrawdownR.toFixed(1)}R`;

const report: Record<string, unknown> = {
  _meta: {
    notice: "OFFLINE SIMULATION on demo-feed history (MetaQuotes-Demo XAUUSD bid). Not verified trading performance, not a live signal.",
    protocolSha256: protocolHash,
    cutEpoch: cut,
    segments: { S1: "2010-01-01..2016-12-31", S2: "2017-01-01..2020-12-31", S3: "2021-01-01..2024-05-12 (the sealed-reserve cut; the reserve itself is never read)" },
    spread: 0.3,
    charts: CHARTS.map(([a, b]) => `${a} (bias ${b})`),
  },
};

// 1. Reference configs (Question 1): every segment, no selection.
console.log(`protocol sha256 ${protocolHash}\n\n== Question 1: old vs new stop rules (pooled 1H+4H+1D, spread 0.30)`);
const ref: Record<string, unknown> = {};
for (const c of REFERENCE) {
  const t = trades(c);
  ref[c.id] = {};
  for (const seg of ["S1", "S2", "S3", "ALL"] as Seg[]) {
    const s = sum(t.ALL, seg);
    (ref[c.id] as Record<string, unknown>)[seg] = s;
    console.log(row(`${c.id} ${seg}`, s));
  }
  for (const [tf] of CHARTS) {
    const s = sum(t[tf], "ALL");
    (ref[c.id] as Record<string, unknown>)[`ALL:${tf}`] = s;
    console.log(row(`${c.id} ALL ${tf}`, s));
  }
  console.log();
}
report.reference = ref;

// Per-year stability of A0 vs B0 (no selection involved).
const yearly: Record<string, Record<string, { n: number; meanR: number | null; stopShare: number | null }>> = { A0: {}, B0: {} };
console.log("== per trigger year, pooled: A0 vs B0 (n, meanR, stop share)");
for (let y = 2010; y <= 2024; y++) {
  const parts = ["A0", "B0"].map((id) => {
    const s = summarize(trades(REFERENCE.find((c) => c.id === id)!).ALL.filter((t) => t.time >= utc(y) && t.time < Math.min(utc(y + 1), cut + 1)), 0);
    yearly[id][y] = { n: s.n, meanR: s.meanR, stopShare: s.stopShare };
    return `${id}: n=${String(s.n).padStart(4)} meanR=${f(s.meanR, 2).padStart(6)} stop=${pct(s.stopShare).padStart(6)}`;
  });
  console.log(`${y}  ${parts.join("   ")}`);
}
report.yearly = yearly;

// 2. Family on S1 only (Question 2).
console.log("\n== Question 2: family, S1 (2010-2016) only, pooled");
const fam = FAMILY.map((c) => ({ c, s: sum(trades(c).ALL, "S1") }));
for (const { c, s } of fam) console.log(row(c.id, s));
report.familyS1 = Object.fromEntries(fam.map(({ c, s }) => [c.id, s]));
const eligible = fam.filter(({ s }) => s.n >= 150 && s.meanR !== null && s.meanR > 0).sort((a, b) => b.s.meanR! - a.s.meanR!);
const picked = eligible[0] ?? null;
console.log(picked ? `\nselected on S1: ${picked.c.id} (meanR ${f(picked.s.meanR)}, n=${picked.s.n})` : "\nselected on S1: NONE (no config has n >= 150 and mean R > 0)");
report.selected = picked ? picked.c.id : null;

// 3. Confirmation and final, only for the selected config.
if (picked) {
  const t = trades(picked.c).ALL;
  const s2 = sum(t, "S2");
  console.log(row(`${picked.c.id} S2`, s2));
  const pass = s2.n >= 100 && s2.meanR! > 0 && s2.lower95! > 0;
  console.log(`S2 gate (n>=100, meanR>0, lower95>0): ${pass ? "PASS" : "FAIL"}`);
  report.confirmation = { s2, pass };
  if (pass) {
    const s3 = sum(t, "S3");
    console.log(row(`${picked.c.id} S3 (final)`, s3));
    report.final = s3;
  }
}

// 4. Cost sensitivity (spread 0.60) for the reference configs.
console.log("\n== spread sensitivity 0.60 (A0, B0; ALL dev segments)");
const sens: Record<string, Summary> = {};
for (const id of ["A0", "B0"]) {
  const s = sum(trades(REFERENCE.find((c) => c.id === id)!, 0.6).ALL, "ALL");
  sens[id] = s;
  console.log(row(`${id} @0.60`, s));
}
report.spreadSensitivity = sens;

mkdirSync(new URL("../reports/", HERE), { recursive: true });
writeFileSync(new URL("../reports/live-rules-results.json", HERE), JSON.stringify(report, null, 2) + "\n");
console.log("\nwrote evaluation/reports/live-rules-results.json");
