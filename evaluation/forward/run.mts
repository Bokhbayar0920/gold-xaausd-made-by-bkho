// Forward test runner (FORWARD_PROTOCOL.md): reads bars fetched by fetch.py, replays the frozen rules from the freeze,
// appends first observations to the append-only ledger, resolves open trades and prints/writes the status.
//   python -I evaluation/forward/fetch.py && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/forward/run.mts
// Offline paper tracking on demo-feed bars: not verified trading performance, never an order.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import { biasOf, replayLive } from "./live.mts";
import { CHARTS, FREEZE, FREEZE_UTC, loadBars, replay, SPREAD, TRACKS, type FTrade } from "./rules.mts";

const HERE = new URL("./", import.meta.url);
const LEDGER = new URL("ledger.json", HERE);
const STATUS = new URL("../reports/forward-status.json", HERE);
const ROOT = new URL("../../", HERE);
/** Everything that defines the test. A change to any of these files makes the runner refuse to run. */
const PINNED = ["evaluation/forward/rules.mts", "evaluation/forward/FORWARD_PROTOCOL.md", "evaluation/book-strategies/strategies.mts", "lib/signal/calendar.ts", "lib/signal/setups/ta.ts", "research/src/time.mts"];
/** The product engine the LIVE/LIVEB tracks replay. If it is edited, only those two tracks are suspended (recorded trades stay); a changed engine is a new test, not forward evidence for the old one. */
const PINNED_LIVE = ["evaluation/forward/live.mts", "lib/signal/live/engine.ts", "lib/signal/live/rules.ts"];
const sha = (p: string) => createHash("sha256").update(readFileSync(new URL(p, ROOT), "utf8").replace(/\r/g, "")).digest("hex");

interface Row extends FTrade { firstSeenUtc: string; resolvedSeenUtc?: string }
interface Ledger {
  meta: { notice: string; freezeUtc: string; createdUtc: string; spread: number; pinned: Record<string, string>; pinnedLive: Record<string, string> };
  trades: Record<string, Row>;
  mismatches: { atUtc: string; key: string; what: string }[];
  runs: { atUtc: string; lastBarUtc: Record<string, string>; barsAfterFreeze: Record<string, number>; open: number; closed: number }[];
}

const nowUtc = new Date().toISOString();
const pinned = Object.fromEntries(PINNED.map((p) => [p, sha(p)]));
const pinnedLive = Object.fromEntries(PINNED_LIVE.map((p) => [p, sha(p)]));
let ledger: Ledger;
if (existsSync(LEDGER)) {
  ledger = JSON.parse(readFileSync(LEDGER, "utf8"));
  const changed = PINNED.filter((p) => ledger.meta.pinned[p] !== pinned[p]);
  if (changed.length) {
    console.error(`REFUSED: pinned rule files changed since the freeze: ${changed.join(", ")}. A changed rule is a new test with a new ledger; do not edit these files.`);
    process.exit(1);
  }
} else {
  ledger = { meta: { notice: "FORWARD PAPER TRACKING on demo-feed bars. Not verified trading performance, not a live signal, never an order.", freezeUtc: FREEZE_UTC, createdUtc: nowUtc, spread: SPREAD, pinned, pinnedLive }, trades: {}, mismatches: [], runs: [] };
}

const liveChanged = PINNED_LIVE.filter((p) => ledger.meta.pinnedLive[p] !== pinnedLive[p]);
const liveSuspended = liveChanged.length > 0;
if (liveSuspended) console.warn(`LIVE/LIVEB SUSPENDED: the product engine changed since the freeze (${liveChanged.join(", ")}); their recorded trades stay, nothing new is appended. Restore the files or start a new ledger.`);
const isLive = (id: string) => TRACKS.find((t) => t.id === id)!.kind === "live";
const existingMismatches = ledger.mismatches.length;
const lastBarUtc: Record<string, string> = {};
const barsAfterFreeze: Record<string, number> = {};
const seen = new Set<string>();
let added = 0;
let resolved = 0;
for (const tf of CHARTS) {
  const data = loadBars(tf);
  const period = TIMEFRAME_SECONDS[tf];
  const last = data.bars[data.bars.length - 1];
  lastBarUtc[tf] = new Date((last.time + period) * 1000).toISOString();
  barsAfterFreeze[tf] = data.bars.filter((b) => b.time + period > FREEZE).length;
  for (const track of TRACKS) {
    if (track.kind === "live" && liveSuspended) continue;
    const trades = track.kind === "live" ? replayLive(track, { tf, bars: data, htf: loadBars(biasOf(tf)), day: loadBars("1D") }) : replay(track, data);
    for (const t of trades) {
      seen.add(t.key);
      const old = ledger.trades[t.key];
      if (!old) {
        ledger.trades[t.key] = { ...t, firstSeenUtc: nowUtc, ...(t.status === "closed" ? { resolvedSeenUtc: nowUtc } : {}) };
        added++;
        continue;
      }
      const drift = (a: number | null, b: number | null) => (a === null || b === null ? a !== b : Math.abs(a - b) > 0.005);
      if (drift(old.fill, t.fill) || drift(old.stop, t.stop) || drift(old.target, t.target)) ledger.mismatches.push({ atUtc: nowUtc, key: t.key, what: `levels moved: was ${old.fill}/${old.stop}/${old.target}, replay ${t.fill}/${t.stop}/${t.target}` });
      if (old.status === "closed") {
        if (t.status !== "closed" || Math.abs((old.r ?? 0) - (t.r ?? 0)) > 0.005) ledger.mismatches.push({ atUtc: nowUtc, key: t.key, what: `closed result changed: was ${old.r}, replay ${t.r}` });
      } else if (t.status === "closed") {
        ledger.trades[t.key] = { ...old, status: "closed", exit: t.exit, exitTime: t.exitTime, r: t.r, resolvedSeenUtc: nowUtc };
        resolved++;
      }
    }
  }
}
for (const [key, row] of Object.entries(ledger.trades)) {
  const tf = row.tf;
  if (!seen.has(key) && !(liveSuspended && isLive(row.track)) && row.entryTime <= Date.parse(lastBarUtc[tf]) / 1000) ledger.mismatches.push({ atUtc: nowUtc, key, what: "recorded trade no longer reproduced by the replay" });
}
const rows = Object.values(ledger.trades);
const open = rows.filter((r) => r.status === "open").length;
// The ledger is rewritten only when something happened (a new trade, a resolution, a mismatch, or the first run); an hourly run
// that finds nothing new leaves the file untouched. The latest heartbeat is in forward-status.json.
if (added > 0 || resolved > 0 || ledger.mismatches.length !== existingMismatches || ledger.runs.length === 0) {
  ledger.runs.push({ atUtc: nowUtc, lastBarUtc, barsAfterFreeze, open, closed: rows.length - open });
  writeFileSync(LEDGER, JSON.stringify(ledger, null, 1) + "\n");
}

// ---- evaluation (predeclared in FORWARD_PROTOCOL.md) ----
const N_MIN = 50;
const monthKey = (sec: number) => { const d = new Date(sec * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
function lower(ts: Row[], alpha: number): number | null {
  const m = new Map<number, { s: number; c: number }>();
  for (const t of ts) { const k = monthKey(t.entryTime); const v = m.get(k) ?? { s: 0, c: 0 }; v.s += t.r!; v.c++; m.set(k, v); }
  const months = [...m.values()];
  if (months.length < 2) return null;
  let a = 0x9e3779b9;
  const rand = () => { a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const means: number[] = [];
  for (let b = 0; b < 10000; b++) { let s = 0, c = 0; for (let k = 0; k < months.length; k++) { const v = months[Math.floor(rand() * months.length)]; s += v.s; c += v.c; } means.push(s / c); }
  means.sort((x, y) => x - y);
  return means[Math.floor(alpha * 10000)];
}
// Expected rate from the development runs (pooled 1H+4H+1D): how long until n = 50.
const liveDev = JSON.parse(readFileSync(new URL("../reports/live-rules-results.json", HERE), "utf8")).reference.B0.ALL.n as number;
const liveBracketDev = JSON.parse(readFileSync(new URL("../reports/live-rules-diagnostics.json", HERE), "utf8")).bracket.B0.ALL.n as number;
const dev = JSON.parse(readFileSync(new URL("../reports/book-strategies-results.json", HERE), "utf8")).strategies;
const lead = JSON.parse(readFileSync(new URL("../reports/book-strategies-lead.json", HERE), "utf8"));
const devN: Record<string, number> = { LIVE: liveDev, LIVEB: liveBracketDev, L3B: lead.DEV.summary.n, ...Object.fromEntries(Object.entries(dev).map(([id, s]) => [id, (s as { dev: { n: number } }).dev.n])) };

const status = TRACKS.map((tr) => {
  const mine = rows.filter((r) => r.track === tr.id);
  const done = mine.filter((r) => r.status === "closed");
  const n = done.length;
  const cum = done.reduce((s, r) => s + r.r!, 0);
  const alpha = tr.alpha;
  const lo = n >= 2 ? lower(done, alpha) : null;
  const perYear = devN[tr.id] / (tr.kind === "live" ? 14.36 : 11); // development spans: 2010-2024-05-12 (live-rules) / 2010-2020 (books)
  const verdict = n < N_MIN ? "insufficient (n < 50)" : cum / n > 0 && lo !== null && lo > 0 ? "PASS" : "FAIL";
  return { track: tr.id, label: tr.label, primary: tr.primary, closed: n, open: mine.length - n, meanR: n ? cum / n : null, cumR: cum, winRate: n ? done.filter((r) => r.r! > 0).length / n : null, lowerBound: lo, alpha, verdict, futilityFlag: n >= 30 && cum <= -15, expectedTradesPerYear: Math.round(perYear * 10) / 10, expectedMonthsToN50: Math.round((N_MIN / perYear) * 12) };
});
writeFileSync(STATUS, JSON.stringify({ _meta: { notice: "FORWARD PAPER TRACKING; see evaluation/forward/FORWARD_PROTOCOL.md", generatedUtc: nowUtc, freezeUtc: FREEZE_UTC, lastBarUtc, barsAfterFreeze, mismatches: ledger.mismatches.length }, status }, null, 1) + "\n");

console.log(`freeze ${FREEZE_UTC} | last closed bar: ${CHARTS.map((tf) => `${tf} ${lastBarUtc[tf]}`).join(", ")}`);
console.log(`bars closed after the freeze: ${CHARTS.map((tf) => `${tf}=${barsAfterFreeze[tf]}`).join(", ")}`);
console.log(`ledger: ${rows.length} trades (${open} open), +${added} new, ${resolved} resolved this run, ${ledger.mismatches.length} mismatches`);
for (const s of status) console.log(`${s.track.padEnd(4)} closed ${String(s.closed).padStart(3)} open ${s.open} mean ${s.meanR === null ? "-" : s.meanR.toFixed(3)} cum ${s.cumR.toFixed(2)} | ~${s.expectedTradesPerYear}/yr -> n=50 in ~${s.expectedMonthsToN50} months | ${s.verdict}${s.futilityFlag ? " [futility flag]" : ""}`);
