// Backtest of the multi-strategy layer on historical gold candles.
//
//   npm run backtest            (cached data; add -- --refresh to download again)
//
// Data: Yahoo Finance GC=F (COMEX gold futures), the app's documented backup source — public, no
// keys, and never the live MT5 bridge. Futures trade a few dollars above spot; the strategies are
// price-pattern rules, so the series works for testing them, but results are futures results.
// Coverage (Yahoo's limits): 5m / 15m / 30m ≈ 60 days, 1H ≈ 2 years, 1D ≈ 10 years; 4H is built
// from 1H, 1W from 1D. No 1m (7 days only): Strict Trend's 1m chart isn't tested.
//
// Out-of-sample: nothing in lib/signal/multi/config.ts was fitted to data, so there's no tuning to
// hide. Still, each chart's history is split in time: the first 60% is reported as "in-sample", the
// last 40% as "out-of-sample", and the OOS columns are the ones to judge. Forward testing (live, on
// MT5 data) isn't covered by this script.
//
// Writes docs/multi-strategy-backtest.md and .backtest-data/report.json (.backtest-data is gitignored).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { CHART_TIMEFRAMES, rebucket, type ChartTimeframe } from "../../lib/candles.ts";
import {
  bySession,
  bySide,
  byRegime,
  byTf,
  historicalCandidates,
  prepareCharts,
  replaySystem,
  routedAndValid,
  simulateAll,
  stats,
  type ManagementMode,
  type Simulated,
  type Stats,
  type Trade,
} from "../../lib/signal/multi/backtest.ts";
import { MODULES } from "../../lib/signal/multi/config.ts";
import type { Bars, StrategyId } from "../../lib/signal/multi/types.ts";
import { SETUP_RULES } from "../../lib/signal/setups/engine.ts";
import { fetchChart, toCandles } from "../../lib/yahoo.ts";

const ROOT = new URL("../../", import.meta.url);
const DATA = new URL(".backtest-data/", ROOT);
const REFRESH = process.argv.includes("--refresh");
const SPREAD = SETUP_RULES.spread;
const WARMUP = 250;
const IS_SHARE = 0.6;

const SOURCES: { tf: ChartTimeframe; interval: string; range: string; seconds: number }[] = [
  { tf: "5m", interval: "5m", range: "60d", seconds: 300 },
  { tf: "15m", interval: "15m", range: "60d", seconds: 900 },
  { tf: "30m", interval: "30m", range: "60d", seconds: 1800 },
  { tf: "1H", interval: "60m", range: "730d", seconds: 3600 },
  { tf: "1D", interval: "1d", range: "10y", seconds: 86400 },
];

async function load(): Promise<{ bars: Bars; fetchedAt: string }> {
  if (!existsSync(DATA)) mkdirSync(DATA, { recursive: true });
  const cache = new URL("candles.json", DATA);
  if (!REFRESH && existsSync(cache)) {
    const saved = JSON.parse(readFileSync(cache, "utf8")) as { bars: Bars; fetchedAt: string };
    if (Date.now() - Date.parse(saved.fetchedAt) < 24 * 3600_000) return saved;
  }
  const bars: Bars = {};
  for (const s of SOURCES) {
    const chart = await fetchChart("GC=F", { interval: s.interval, range: s.range, includePrePost: "false" }, 0);
    bars[s.tf] = toCandles(chart, s.seconds);
    console.log(`  ${s.tf}: ${bars[s.tf]!.length} bars from ${new Date(bars[s.tf]![0].time * 1000).toISOString().slice(0, 10)}`);
  }
  bars["4H"] = rebucket(bars["1H"]!, 14400);
  bars["1W"] = rebucket(bars["1D"]!, 7 * 86400);
  const saved = { bars, fetchedAt: new Date().toISOString() };
  writeFileSync(cache, JSON.stringify(saved));
  return saved;
}

type Row = { label: string; all: Stats; is: Stats; oos: Stats };

async function main() {
  console.log("Loading GC=F history…");
  const { bars, fetchedAt } = await load();
  const lastTime = Math.max(...Object.values(bars).map((b) => b!.at(-1)!.time));
  const nowSec = lastTime + 1;
  const t0 = performance.now();
  const charts = prepareCharts(bars, nowSec);
  // Per chart: where in-sample ends (60% of its tested history).
  const cutoff: Partial<Record<ChartTimeframe, number>> = {};
  for (const tf of CHART_TIMEFRAMES) {
    const c = charts[tf];
    if (!c || c.closed <= WARMUP) continue;
    const start = c.bars[WARMUP].time;
    const end = c.bars[c.closed - 1].time;
    cutoff[tf] = start + IS_SHARE * (end - start);
  }
  const isTrade = (t: Trade) => t.setup.triggerBarTime < (cutoff[t.setup.tf] ?? Infinity);

  const strategies = Object.keys(MODULES) as StrategyId[];
  const raw = new Map<StrategyId, Simulated[]>();
  for (const s of strategies) {
    const tfs = MODULES[s].timeframes.filter((tf) => charts[tf]);
    raw.set(s, simulateAll(historicalCandidates(s, tfs, charts, SPREAD, WARMUP), charts, "fixed"));
    console.log(`  ${s}: ${raw.get(s)!.length} setups`);
  }
  const trades = (sims: Simulated[]) => sims.map((x) => x.trade).filter((t): t is Trade => t !== null);
  const row = (label: string, sims: Simulated[]): Row => {
    const ts = trades(sims);
    return { label, all: stats(ts), is: stats(ts.filter(isTrade)), oos: stats(ts.filter((t) => !isTrade(t))) };
  };

  const rows: Row[] = [];
  // A. The existing Strict Trend engine, exactly as it trades today (its own rules only).
  rows.push(row("A. Strict Trend (existing engine)", raw.get("strict-trend")!));
  // The same setups through the decision engine alone (routing + validation): the like-for-like baseline for C and D.
  rows.push(row("A′. Strict Trend through the decision engine", replaySystem(raw.get("strict-trend")!, SPREAD)));
  // B. Each new strategy on its own: every setup it finds, then only the routed + validated ones.
  const newOnes = strategies.filter((s) => s !== "strict-trend");
  for (const s of newOnes) {
    rows.push(row(`B. ${s} — all setups (no routing)`, raw.get(s)!));
    rows.push(row(`B. ${s} — routed + validated`, routedAndValid(raw.get(s)!, SPREAD)));
  }
  // C. Strict Trend plus each new strategy, through the live decision engine.
  for (const s of newOnes) rows.push(row(`C. Strict Trend + ${s} (decision engine)`, replaySystem([...raw.get("strict-trend")!, ...raw.get(s)!], SPREAD)));
  // D. The complete multi-strategy system.
  const all = strategies.flatMap((s) => raw.get(s)!);
  const system = replaySystem(all, SPREAD);
  rows.push(row("D. Complete multi-strategy system (decision engine)", system));

  // D with trade management variants (re-simulated on the same taken setups).
  const mgmtRows: Row[] = (["fixed", "breakeven", "partial", "trail"] as ManagementMode[]).map((mode) =>
    row(`D. management: ${mode}`, simulateAll(system.map((x) => ({ tf: x.tf, candidate: x.candidate })), charts, mode)),
  );

  const dTrades = trades(system);
  const report = {
    fetchedAt,
    source: "Yahoo Finance GC=F (COMEX gold futures)",
    coverage: Object.fromEntries(
      CHART_TIMEFRAMES.filter((tf) => charts[tf]).map((tf) => [tf, { from: new Date(charts[tf]!.bars[0].time * 1000).toISOString().slice(0, 10), to: new Date(charts[tf]!.bars[charts[tf]!.closed - 1].time * 1000).toISOString().slice(0, 10), bars: charts[tf]!.closed, oosFrom: cutoff[tf] ? new Date(cutoff[tf]! * 1000).toISOString().slice(0, 10) : null }]),
    ),
    rows,
    management: mgmtRows,
    system: { bySide: bySide(dTrades), byTf: byTf(dTrades), byRegime: byRegime(dTrades), bySession: bySession(dTrades) },
    perStrategy: Object.fromEntries(newOnes.map((s) => {
      const ts = trades(routedAndValid(raw.get(s)!, SPREAD));
      return [s, { bySide: bySide(ts), byTf: byTf(ts), byRegime: byRegime(ts), bySession: bySession(ts) }];
    })),
    seconds: Math.round((performance.now() - t0) / 100) / 10,
  };
  writeFileSync(new URL("report.json", DATA), JSON.stringify(report, null, 1));
  writeFileSync(new URL("docs/multi-strategy-backtest.md", ROOT), markdown(report));
  console.log(`Done in ${report.seconds}s. Wrote docs/multi-strategy-backtest.md`);
}

const f = (v: number | null, pct = false) => (v === null ? "—" : pct ? `${Math.round(v * 100)}%` : v.toFixed(2));
const line = (label: string, s: Stats) =>
  `| ${label} | ${s.trades} | ${f(s.winRate, true)} | ${f(s.profitFactor)} | ${f(s.expectancy)} | ${f(s.grossExpectancy)} | ${f(s.avgPlannedRR)} | ${f(s.avgWinR)} | ${f(s.avgLossR)} | ${s.maxDrawdownR.toFixed(2)} | ${s.maxConsecutiveLosses} |`;
const HEAD = "| | Trades | Win | PF | Exp. net R | Exp. gross R | Planned R:R | Avg win R | Avg loss R | Max DD R | Max loss streak |\n|---|---|---|---|---|---|---|---|---|---|---|";

function markdown(r: {
  fetchedAt: string;
  source: string;
  coverage: Record<string, { from: string; to: string; bars: number; oosFrom: string | null }>;
  rows: Row[];
  management: Row[];
  system: Record<string, Record<string, Stats>>;
  perStrategy: Record<string, Record<string, Record<string, Stats>>>;
}): string {
  const table = (rows: Row[], pick: "all" | "is" | "oos") => [HEAD, ...rows.map((x) => line(x.label, x[pick]))].join("\n");
  const breakdownTable = (b: Record<string, Stats>) => [HEAD, ...Object.entries(b).map(([k, s]) => line(k, s))].join("\n");
  return `# Multi-strategy backtest

Generated by \`scripts/backtest/multi-backtest.mts\` from ${r.source}, data fetched ${r.fetchedAt.slice(0, 16).replace("T", " ")} UTC.
**Futures data, not the broker's spot feed; past results don't predict future results. Nothing here was optimized: every
threshold is the configuration's a-priori value.** Costs: the $${SPREAD.toFixed(2)} spread inside every entry, plus commission and
slippage per trade (lib/signal/multi/config.ts COSTS). Exits: stop checked before target in every bar.

| Chart | From | To | Closed bars | Out-of-sample from |
|---|---|---|---|---|
${Object.entries(r.coverage).map(([tf, c]) => `| ${tf} | ${c.from} | ${c.to} | ${c.bars} | ${c.oosFrom ?? "—"} |`).join("\n")}

A = every setup of the existing Strict Trend engine as it trades today. A′ = the same setups through the new
decision engine (regime routing + validation), the baseline the C and D rows should be compared with.
B "all setups" = every trigger of the module with no routing or R:R floor (diagnostic only; these never reach a
verdict); "routed + validated" = what the module would actually contribute.

R = multiples of the planned risk. "Exp. net R" = average result per trade after commission and slippage.
In-sample / out-of-sample: each chart's tested history split 60% / 40% in time.

## Out-of-sample (the last 40% of each chart's history)

${table(r.rows, "oos")}

## In-sample (the first 60%)

${table(r.rows, "is")}

## Whole period

${table(r.rows, "all")}

## Complete system with trade management (whole period)

${[HEAD, ...r.management.map((x) => line(x.label, x.all))].join("\n")}

## Complete system by direction, timeframe, regime and session (whole period)

### By direction
${breakdownTable(r.system.bySide)}

### By timeframe
${breakdownTable(r.system.byTf)}

### By regime at the trigger
${breakdownTable(r.system.byRegime)}

### By session (UTC, DST-aware London / New York hours)
${breakdownTable(r.system.bySession)}

## New strategies (routed + validated), by regime and session (whole period)

${Object.entries(r.perStrategy)
  .map(([s, b]) => `### ${s}\n\nBy regime:\n\n${breakdownTable(b.byRegime)}\n\nBy session:\n\n${breakdownTable(b.bySession)}`)
  .join("\n\n")}

## Not covered

- Forward testing on live MT5 data (needs the strategies running in shadow mode for weeks; not done yet).
- The 1m chart (Yahoo keeps 7 days of 1-minute bars).
- News blackout before 2026 (the release calendar starts in 2026, so older 1H / 1D triggers aren't news-filtered).
- Broker-specific spread changes and slippage beyond the flat assumptions.
`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
