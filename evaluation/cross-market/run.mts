// Cross-market check of the perfect-order lead (PROTOCOL.md): run ONCE.
//   python -I evaluation/cross-market/fetch.py EURUSD GBPUSD USDJPY XAGUSD
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/cross-market/run.mts
// Offline simulation on demo-feed history: not verified trading performance.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import type { Candle } from "../../lib/types.ts";
import { mirror } from "../../lib/signal/setups/ta.ts";
import { serverToUtc } from "../../research/src/time.mts";
import { features, STRATEGIES, type Feat } from "../book-strategies/strategies.mts";

const HERE = new URL("./", import.meta.url);
const sha = (u: URL) => createHash("sha256").update(readFileSync(u, "utf8").replace(/\r/g, "")).digest("hex");
const SPREADS: Record<string, number> = { EURUSD: 0.0001, GBPUSD: 0.00015, USDJPY: 0.015, XAGUSD: 0.03 };
const CHARTS: ChartTimeframe[] = ["1H", "4H", "1D"];
const FILE: Record<string, string> = { "1H": "H1", "4H": "H4", "1D": "D1" };
const WARM = 210;
const G = { minRiskAtr: 0.5, maxRiskAtr: 4, rr: 2, maxSpreadRiskShare: 0.2, maxSpreadAtr: 0.5 };
const ALPHA = 0.025;
const MIN_YEARS_H1 = 8;
const detect = STRATEGIES.find((s) => s.id === "L3")!.detect;

interface Ctx { sym: string; tf: ChartTimeframe; period: number; long: Feat; short: Feat; n: number; first: number; last: number }
interface T { sym: string; tf: ChartTimeframe; side: "long" | "short"; time: number; r: number; riskAtr: number; hold?: number; exit: string }

function load(sym: string, tf: ChartTimeframe): Ctx | null {
  const path = new URL(`data/${sym}_${FILE[tf]}.json`, HERE);
  if (!existsSync(path)) return null;
  const raw = JSON.parse(readFileSync(path, "utf8")) as { meta: { fetchedAtUtc: string }; rows: number[][] };
  const fetched = Date.parse(raw.meta.fetchedAtUtc) / 1000;
  const period = TIMEFRAME_SECONDS[tf];
  const bars: Candle[] = [];
  for (const [t, o, h, l, c] of raw.rows) {
    const time = serverToUtc(t);
    if (time + period > fetched || (bars.length && time <= bars[bars.length - 1].time)) continue;
    bars.push({ time, open: o, high: h, low: l, close: c });
  }
  if (bars.length < WARM + 50) return null;
  return { sym, tf, period, n: bars.length, first: bars[0].time, last: bars[bars.length - 1].time, long: features(bars), short: features(mirror(bars)) };
}

const admit = (atr: number, risk: number, sp: number) => atr > 0 && risk >= G.minRiskAtr * atr && risk <= G.maxRiskAtr * atr && sp <= G.maxSpreadRiskShare * risk && sp <= G.maxSpreadAtr * atr;

function bracket(b: Candle[], i: number, stop: number, sp: number): { k: number; r: number; exit: string } | null {
  const fill = b[i].close + sp;
  const risk = fill - stop;
  const target = fill + G.rr * risk;
  for (let k = i + 1; k < b.length; k++) {
    if (b[k].low <= stop) return { k, r: (Math.min(stop, b[k].open) - fill) / risk, exit: "stop" };
    if (b[k].high >= target) return { k, r: G.rr, exit: "target" };
  }
  return null;
}

/** mode "book": Lien's exit (L3B); mode "bracket": fixed 2R (H2). Same sequencing as book-strategies/common.mts. */
function trades(c: Ctx, mode: "book" | "bracket", sp: number): T[] {
  const out: T[] = [];
  for (let i = WARM; i < c.n; i++) {
    for (const side of ["long", "short"] as const) {
      const f = c[side];
      const stop = detect(f, i);
      if (stop === null || !Number.isFinite(stop)) continue;
      const fill = f.b[i].close + sp;
      const risk = fill - stop;
      if (!admit(f.atr[i], risk, sp)) continue;
      const time = f.b[i].time + c.period;
      if (mode === "bracket") {
        const res = bracket(f.b, i, stop, sp);
        if (!res) return out;
        out.push({ sym: c.sym, tf: c.tf, side, time, r: res.r, riskAtr: risk / f.atr[i], exit: res.exit });
        i = res.k;
      } else {
        let done: { k: number; px: number; exit: string } | null = null;
        for (let k = i + 1; k < c.n && !done; k++) {
          if (f.b[k].low <= stop) done = { k, px: Math.min(stop, f.b[k].open), exit: "stop" };
          else if (!f.stack[k] && k + 1 < c.n) done = { k: k + 1, px: f.b[k + 1].open, exit: "book" };
        }
        if (!done) return out;
        out.push({ sym: c.sym, tf: c.tf, side, time, r: (done.px - fill) / risk, riskAtr: risk / f.atr[i], exit: done.exit, hold: done.k - i });
        i = done.k;
      }
      break;
    }
  }
  return out;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const monthKey = (sec: number) => { const d = new Date(sec * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
function lower(ts: T[], alpha: number): number | null {
  const m = new Map<number, { s: number; c: number }>();
  for (const t of ts) { const k = monthKey(t.time); const v = m.get(k) ?? { s: 0, c: 0 }; v.s += t.r; v.c++; m.set(k, v); }
  const months = [...m.values()];
  if (months.length < 2) return null;
  const rand = rng(20261208);
  const means: number[] = [];
  for (let b = 0; b < 10000; b++) { let s = 0, c = 0; for (let k = 0; k < months.length; k++) { const v = months[Math.floor(rand() * months.length)]; s += v.s; c += v.c; } means.push(s / c); }
  means.sort((x, y) => x - y);
  return means[Math.floor(alpha * 10000)];
}
function stats(ts: T[]) {
  const n = ts.length;
  if (!n) return { n: 0, meanR: null, winRate: null, profitFactor: null, totalR: 0, lower: null as number | null };
  const tot = ts.reduce((a, t) => a + t.r, 0);
  const gain = ts.filter((t) => t.r > 0).reduce((a, t) => a + t.r, 0);
  const loss = -ts.filter((t) => t.r < 0).reduce((a, t) => a + t.r, 0);
  return { n, meanR: tot / n, winRate: ts.filter((t) => t.r > 0).length / n, profitFactor: loss > 0 ? gain / loss : null, totalR: tot, lower: lower(ts, ALPHA) };
}

/** Matched null: each trade's symbol, chart, side and stop distance (ATR) at a random bar; H1 also keeps the holding bars (drift null), H2 resolves the same 2R bracket. */
function nullTest(ts: T[], ctxs: Record<string, Ctx>, mode: "book" | "bracket", reps = 500, seed = 91): { p: number; nullMean: number } {
  const obs = ts.reduce((a, t) => a + t.r, 0) / ts.length;
  const rand = rng(seed);
  const means: number[] = [];
  for (let r = 0; r < reps; r++) {
    let total = 0;
    for (const t of ts) {
      const c = ctxs[`${t.sym}:${t.tf}`];
      const f = c[t.side];
      const sp = SPREADS[t.sym];
      for (let tries = 0; tries < 50; tries++) {
        const i = WARM + Math.floor(rand() * (c.n - WARM - 1));
        const fill = f.b[i].close + sp;
        const risk = t.riskAtr * f.atr[i];
        const stop = fill - risk;
        if (!admit(f.atr[i], risk, sp)) continue;
        if (mode === "bracket") {
          const res = bracket(f.b, i, stop, sp);
          if (!res) continue;
          total += res.r;
        } else {
          const end = i + (t.hold ?? 1);
          if (end >= c.n) continue;
          let px = f.b[end].open;
          for (let k = i + 1; k <= end; k++) if (f.b[k].low <= stop) { px = Math.min(stop, f.b[k].open); break; }
          total += (px - fill) / risk;
        }
        break;
      }
    }
    means.push(total / ts.length);
  }
  return { p: (means.filter((m) => m >= obs).length + 1) / (reps + 1), nullMean: means.reduce((a, b) => a + b, 0) / reps };
}

const f3 = (v: number | null) => (v === null ? "n/a" : v.toFixed(3));
const ctxs: Record<string, Ctx> = {};
const symbols: string[] = [];
const coverage: Record<string, unknown> = {};
for (const sym of Object.keys(SPREADS)) {
  const h1 = load(sym, "1H");
  if (!h1 || (h1.last - h1.first) / (365.25 * 86400) < MIN_YEARS_H1) { console.log(`${sym}: excluded (fewer than ${MIN_YEARS_H1} years of 1H bars or no data)`); continue; }
  symbols.push(sym);
  for (const tf of CHARTS) {
    const c = tf === "1H" ? h1 : load(sym, tf);
    if (!c) continue;
    ctxs[`${sym}:${tf}`] = c;
    coverage[`${sym}:${tf}`] = { bars: c.n, from: new Date(c.first * 1000).toISOString().slice(0, 10), to: new Date(c.last * 1000).toISOString().slice(0, 10) };
  }
}
console.log("symbols:", symbols.join(", "));
const out: Record<string, unknown> = { _meta: { notice: "OFFLINE SIMULATION on demo-feed history. Not verified trading performance; research only.", protocolSha256: sha(new URL("PROTOCOL.md", HERE)), strategiesSha256: sha(new URL("../book-strategies/strategies.mts", HERE)), alpha: ALPHA, spreads: SPREADS, symbols }, coverage };
const verdicts: Record<string, string> = {};
for (const [id, mode] of [["H1", "book"], ["H2", "bracket"]] as const) {
  const all: T[] = [];
  const dbl: T[] = [];
  for (const c of Object.values(ctxs)) { all.push(...trades(c, mode, SPREADS[c.sym])); dbl.push(...trades(c, mode, 2 * SPREADS[c.sym])); }
  const s = stats(all);
  const nl = s.n ? nullTest(all, ctxs, mode) : { p: 1, nullMean: 0 };
  const perSym = Object.fromEntries(symbols.map((sy) => [sy, stats(all.filter((t) => t.sym === sy))]));
  const perChart = Object.fromEntries(CHARTS.map((tf) => [tf, stats(all.filter((t) => t.tf === tf))]));
  const perSide = { long: stats(all.filter((t) => t.side === "long")), short: stats(all.filter((t) => t.side === "short")) };
  const sd = stats(dbl);
  const positive = Object.values(perSym).filter((x) => x.meanR !== null && x.meanR > 0).length;
  const pass = s.n >= 200 && s.meanR !== null && s.meanR > 0 && s.lower !== null && s.lower > 0 && nl.p <= 0.05 && positive >= 3;
  verdicts[id] = pass ? "PASS" : "FAIL";
  console.log(`\n${id} (${mode === "book" ? "L3B, Lien exit" : "L3 fixed 2R"}): n=${s.n} meanR=${f3(s.meanR)} lower(${ALPHA})=${f3(s.lower)} win=${s.winRate === null ? "n/a" : (s.winRate * 100).toFixed(1) + "%"} PF=${f3(s.profitFactor)} nullMean=${f3(nl.nullMean)} nullP=${nl.p.toFixed(3)} symbolsPositive=${positive}/${symbols.length}  => ${verdicts[id]}`);
  for (const [k, v] of Object.entries(perSym)) console.log(`   ${k}: n=${v.n} meanR=${f3(v.meanR)}`);
  for (const [k, v] of Object.entries(perChart)) console.log(`   ${k}: n=${v.n} meanR=${f3(v.meanR)}`);
  for (const [k, v] of Object.entries(perSide)) console.log(`   ${k}: n=${v.n} meanR=${f3(v.meanR)}`);
  console.log(`   spread x2: n=${sd.n} meanR=${f3(sd.meanR)}`);
  out[id] = { mode, pooled: s, null: nl, perSymbol: perSym, perChart, perSide, spreadDoubled: sd, symbolsPositive: positive, verdict: verdicts[id] };
}
out.verdicts = verdicts;
writeFileSync(new URL("../reports/cross-market-results.json", HERE), JSON.stringify(out, null, 2) + "\n");
