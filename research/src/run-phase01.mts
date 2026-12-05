// Phase 01 runner: executes the implementation audits on the real MT5 history and writes
// research/reports/implementation-audit.json. Offline and read-only: it reads research/data/raw, calls the unchanged
// pure setup engines, and writes only under research/reports.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/run-phase01.mts [--quick]
//
// `--quick` shrinks every sample (for a smoke run); the committed report comes from the full run.
import { mkdirSync, writeFileSync } from "node:fs";
import type { ChartTimeframe } from "../../lib/candles.ts";
import { DIRECTION_TIMEFRAME, SETUP_RULES, TRADE_TIMEFRAMES } from "../../lib/signal/setups/engine.ts";
import {
  bridgeOffsetExposure,
  costAccounting,
  fillAssumption,
  liveSpread,
  lookaheadAudit,
  repaintStats,
  replay,
  sampleInstants,
  spreadSensitivity,
  uniqueSetups,
  type Kind,
} from "./audits.mts";
import { loadSeries, type Series } from "./feed.mts";

const QUICK = process.argv.includes("--quick");
const REPORTS = new URL("../reports/", import.meta.url);

const TRADE_TFS = [...new Set(Object.values(TRADE_TIMEFRAMES).flat())] as ChartTimeframe[]; // 1m 5m 15m 30m 1H
const NEED = [...new Set([...TRADE_TFS, ...TRADE_TFS.map((tf) => DIRECTION_TIMEFRAME[tf]!)])] as ChartTimeframe[];
const POLLS: Record<string, number> = { "1m": 8000, "5m": 8000, "15m": 8000, "30m": 12000, "1H": 12000 };
const N_INSTANTS = QUICK ? 30 : 150;
const BASE = SETUP_RULES.spread; // the production default, $0.30

const series = Object.fromEntries(NEED.map((tf) => [tf, loadSeries(tf)])) as Record<ChartTimeframe, Series>;
const iso = (sec: number) => new Date(sec * 1000).toISOString();
const log = (...a: unknown[]) => console.log(...a);

const report: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  note: "Descriptive audit of the code on real MT5 history. NOT a performance result: no win rate, expectancy or profit is claimed here.",
  baseSpreadUsd: BASE,
  data: Object.fromEntries(NEED.map((tf) => [tf, { bars: series[tf].candles.length, firstUtc: iso(series[tf].candles[0].time), lastUtc: iso(series[tf].candles.at(-1)!.time) }])),
};

const lookahead: unknown[] = [];
const repaint: unknown[] = [];
const sensitivity: unknown[] = [];
const accounting: unknown[] = [];
const fills: unknown[] = [];
const counts: unknown[] = [];

for (const kind of ["trend", "range"] as Kind[]) {
  for (const tf of TRADE_TFS) {
    const trade = series[tf];
    const dir = series[DIRECTION_TIMEFRAME[tf]!];
    const t0 = Date.now();

    // 1. look-ahead
    lookahead.push(lookaheadAudit(kind, trade, dir, sampleInstants(trade, N_INSTANTS, 11), BASE));

    // 2. repainting: constant spread (isolates the scan window / one-setup-at-a-time state) and live-like spread (adds the spread of the moment)
    const n = trade.candles.length;
    const polls = Math.min(QUICK ? 1500 : POLLS[tf], n - 1600);
    const from = n - polls;
    const constant = replay(kind, trade, dir, from, n, () => BASE);
    const live = replay(kind, trade, dir, from, n, (k) => liveSpread(trade.spreadUsd[k]));
    repaint.push({ constantSpread: repaintStats(kind, tf, constant), liveSpreadProxy: repaintStats(kind, tf, live), pollsRange: [iso(trade.candles[from].time), iso(trade.candles[n - 1].time)] });

    // 3. spread sensitivity
    sensitivity.push(spreadSensitivity(kind, trade, dir, sampleInstants(trade, N_INSTANTS, 23), [0.1, 0.15, 0.3, 0.5, 1.0], BASE));

    // 4. cost accounting and fill assumption on every distinct setup the constant-spread replay produced
    const uniq = uniqueSetups(constant, trade);
    accounting.push({ kind, tf, ...costAccounting(uniq, trade, BASE) });
    fills.push({ kind, tf, ...fillAssumption(uniq, trade, BASE) });

    // sample sizes only (what Phase 02 will have to work with); outcomes are deliberately not summarised here
    const byPattern: Record<string, number> = {};
    for (const c of uniq) byPattern[`${c.pattern}:${c.side}`] = (byPattern[`${c.pattern}:${c.side}`] ?? 0) + 1;
    counts.push({ kind, tf, replayedBars: polls, distinctSetups: uniq.length, byPatternAndSide: byPattern });
    log(`${kind.padEnd(5)} ${tf.padEnd(3)} polls=${polls} setups=${uniq.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
}

report.lookahead = lookahead;
report.repainting = repaint;
report.spreadSensitivity = sensitivity;
report.costAccounting = accounting;
report.fillAssumption = fills;
report.sampleSizes = counts;
report.bridgeOffsetExposure = NEED.filter((tf) => ["1m", "5m", "15m", "30m", "1H", "4H"].includes(tf)).map((tf) => bridgeOffsetExposure(series[tf]));

mkdirSync(REPORTS, { recursive: true });
writeFileSync(new URL(QUICK ? "implementation-audit.quick.json" : "implementation-audit.json", REPORTS), JSON.stringify(report, null, 2));
log("report written");
