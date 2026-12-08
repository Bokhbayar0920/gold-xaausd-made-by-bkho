// Amendment 1 of PROTOCOL.md: the single lead (L3 with Lien's own exit), once on S3, with a drift null on development and S3.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/book-strategies/lead.mts
// Offline simulation on demo-feed history: not verified trading performance.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { rng } from "../live-rules/replay.mts";
import { admit, CHARTS, ctxs, HERE, inSeg, lowerAt, perfectOrderBookExit, SEG, sum, WARM, type Seg, type T } from "./common.mts";

const protocolHash = createHash("sha256").update(readFileSync(new URL("PROTOCOL.md", HERE))).digest("hex");
const SPREAD = 0.3;

/** Same side, chart, stop distance (ATR) and holding bars as each trade, at a random bar of the segment. */
function driftNull(ts: T[], seg: Seg, reps = 500, seed = 91): { p: number; nullMean: number } {
  const pool: Record<string, number[]> = {};
  for (const tf of CHARTS) {
    const c = ctxs[tf];
    pool[tf] = [];
    for (let i = WARM; i < c.n - 1; i++) {
      const t = c.f.long.b[i].time + c.period;
      if (!c.blocked[i] && t >= SEG[seg][0] && t < SEG[seg][1]) pool[tf].push(i);
    }
  }
  const obs = ts.reduce((a, t) => a + t.r, 0) / ts.length;
  const rand = rng(seed);
  const means: number[] = [];
  for (let r = 0; r < reps; r++) {
    let total = 0;
    for (const t of ts) {
      const c = ctxs[t.tf];
      const f = c.f[t.side];
      for (let tries = 0; tries < 50; tries++) {
        const i = pool[t.tf][Math.floor(rand() * pool[t.tf].length)];
        const end = i + (t.hold ?? 1);
        if (end >= c.n) continue;
        const fill = f.b[i].close + SPREAD;
        const risk = t.riskAtr * f.atr[i];
        const stop = fill - risk;
        if (!admit(f.atr[i], risk, SPREAD)) continue;
        let px = f.b[end].open;
        for (let k = i + 1; k < end; k++) if (f.b[k].low <= stop) { px = Math.min(stop, f.b[k].open); break; }
        if (t.exit === "stop" && f.b[end].low <= stop) px = Math.min(stop, f.b[end].open);
        total += (px - fill) / risk;
        break;
      }
    }
    means.push(total / ts.length);
  }
  return { p: (means.filter((m) => m >= obs).length + 1) / (reps + 1), nullMean: means.reduce((a, b) => a + b, 0) / reps };
}

const f3 = (v: number | null) => (v === null ? "n/a" : v.toFixed(3));
const all = CHARTS.flatMap((tf) => perfectOrderBookExit(ctxs[tf], SPREAD));
const out: Record<string, unknown> = { _meta: { protocolSha256: protocolHash, notice: "OFFLINE SIMULATION; Amendment 1 lead, information only (not an RR >= 2 signal)" } };
for (const seg of ["DEV", "S3"] as Seg[]) {
  const ts = all.filter((t) => inSeg(t, seg));
  const s = sum(ts);
  const nl = driftNull(ts, seg);
  const perChart = Object.fromEntries(CHARTS.map((tf) => [tf, sum(ts.filter((t) => t.tf === tf))]));
  const perSide = { long: sum(ts.filter((t) => t.side === "long")), short: sum(ts.filter((t) => t.side === "short")) };
  const avgHold = ts.reduce((a, t) => a + (t.hold ?? 0), 0) / ts.length;
  console.log(`${seg}: n=${s.n} meanR=${f3(s.meanR)} lo95=${f3(s.lower95)} lowerBonf(0.05/6)=${f3(lowerAt(ts, 0.05 / 6))} win=${((s.winRate ?? 0) * 100).toFixed(1)}% PF=${f3(s.profitFactor)} maxDD=${s.maxDrawdownR.toFixed(1)}R  driftNullMean=${f3(nl.nullMean)} p=${nl.p.toFixed(3)}  avgHold=${avgHold.toFixed(1)} bars`);
  for (const tf of CHARTS) { const c = perChart[tf] as ReturnType<typeof sum>; console.log(`   ${tf}: n=${c.n} meanR=${f3(c.meanR)} lo95=${f3(c.lower95)}`); }
  for (const sd of ["long", "short"] as const) { const c = perSide[sd]; console.log(`   ${sd}: n=${c.n} meanR=${f3(c.meanR)} lo95=${f3(c.lower95)}`); }
  out[seg] = { summary: s, drift: nl, perChart, perSide, avgHoldBars: avgHold };
}
const s3 = (out.S3 as { summary: ReturnType<typeof sum> }).summary;
const pass = s3.n >= 50 && s3.meanR !== null && s3.meanR > 0 && s3.lower95 !== null && s3.lower95 > 0;
console.log(`S3 gate (n>=50, meanR>0, lower95>0): ${pass ? "PASS" : "FAIL"}`);
out.s3Gate = pass ? "PASS" : "FAIL";
writeFileSync(new URL("../reports/book-strategies-lead.json", HERE), JSON.stringify(out, null, 2) + "\n");
