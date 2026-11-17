// Backtest of the multi-regime engine on the broker's own MT5 XAUUSD history.
//
//   python -I scripts/backtest/fetch_mt5_history.py     (once: downloads the history, read-only)
//   python -I scripts/backtest/measure_mt5_offsets.py   (once: the broker's UTC offset per week)
//   npm run backtest:mt5
//   FORWARD_FROM=2026-11-18 npm run backtest:mt5     (forward test: docs/forward-validation-plan.md)
//
// Protocol, split and activation criteria: docs/multi-regime-validation.md (fixed before this ran).
// Writes docs/multi-regime-backtest.md, lib/signal/multi/performance.json (the dashboard's summary)
// and .backtest-data/mt5-report.json.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import {
  bySession,
  bySide,
  byTf,
  historicalCandidates,
  prepareCharts,
  replayBook,
  simulateAll,
  stats,
  type Simulated,
  type Stats,
  type Trade,
} from "../../lib/signal/multi/backtest.ts";
import { COSTS, GUARD_CONFIG, MODULES } from "../../lib/signal/multi/config.ts";
import type { Bars, Regime, StrategyId } from "../../lib/signal/multi/types.ts";
import type { Candle } from "../../lib/types.ts";
import { SETUP_RULES } from "../../lib/signal/setups/engine.ts";

const ROOT = new URL("../../", import.meta.url);
const DATA = new URL(".backtest-data/mt5/", ROOT);
const WARMUP = 300;
const APP_SPREAD = SETUP_RULES.spread;
const HOLDOUT_FROM_SHARE = 0.6;
const FOLDS = 6;
const FILES: [string, ChartTimeframe][] = [
  ["M5", "5m"],
  ["M15", "15m"],
  ["M30", "30m"],
  ["H1", "1H"],
  ["H4", "4H"],
  ["D1", "1D"],
  ["W1", "1W"],
];
const WEEK = 7 * 86400;
const SHIFT = 2.5 * 86400;

interface Raw {
  server: string;
  point: number;
  fetchedAt: string;
  rows: [number, number, number, number, number, number, number][];
}

function load() {
  if (!existsSync(new URL("offsets.json", DATA))) throw new Error("Run scripts/backtest/fetch_mt5_history.py and measure_mt5_offsets.py first.");
  const offsets = JSON.parse(readFileSync(new URL("offsets.json", DATA), "utf8")) as { weeks: Record<string, [number, string]>; liveOffset: number | null };
  const keys = Object.keys(offsets.weeks).map(Number).sort((a, b) => a - b);
  const offsetFor = (serverSec: number): number => {
    const k = Math.floor((serverSec - SHIFT) / WEEK);
    const hit = offsets.weeks[String(k)];
    if (hit) return hit[0];
    // A week without H1 bars of its own (e.g. a daily bar on a holiday): the nearest measured week.
    const near = keys.reduce((best, x) => (Math.abs(x - k) < Math.abs(best - k) ? x : best), keys[0]);
    return offsets.weeks[String(near)][0];
  };
  const bars: Bars = {};
  let meta: Raw | null = null;
  const spreads: number[] = [];
  for (const [file, tf] of FILES) {
    const raw = JSON.parse(readFileSync(new URL(`${file}.json`, DATA), "utf8")) as Raw;
    meta ??= raw;
    const out: Candle[] = [];
    for (const [t, o, h, l, c, , sp] of raw.rows) {
      const time = t - offsetFor(t) * 3600;
      if (out.length && time <= out[out.length - 1].time) continue; // a clock change overlap: keep the first
      out.push({ time, open: o, high: h, low: l, close: c });
      if (tf === "5m") spreads.push(sp * raw.point);
    }
    bars[tf] = out;
  }
  // DEV_ONLY=1: cut every chart at the holdout boundary (for finding bugs without seeing the holdout).
  if (process.env.DEV_ONLY) {
    const m15 = bars["15m"]!;
    const cut = m15[WARMUP].time + HOLDOUT_FROM_SHARE * (m15[m15.length - 1].time - m15[WARMUP].time);
    for (const tf of Object.keys(bars) as ChartTimeframe[]) bars[tf] = bars[tf]!.filter((c) => c.time < cut);
    console.log(`DEV_ONLY: every chart cut at ${new Date(cut * 1000).toISOString().slice(0, 10)} (no holdout data loaded)`);
  }
  spreads.sort((a, b) => a - b);
  const pct = (p: number) => spreads[Math.min(spreads.length - 1, Math.floor(p * spreads.length))];
  const counts = Object.values(offsets.weeks).reduce<Record<string, number>>((acc, [, src]) => ((acc[src] = (acc[src] ?? 0) + 1), acc), {});
  return { bars, server: meta!.server, fetchedAt: meta!.fetchedAt, spread: { p50: pct(0.5), p75: pct(0.75), p95: pct(0.95) }, offsetSources: counts, liveOffset: offsets.liveOffset };
}

const trades = (sims: Simulated[]) => sims.map((x) => x.trade).filter((t): t is Trade => t !== null);
const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

async function main() {
  const t0 = performance.now();
  const data = load();
  // Protocol amendment: the app's assumed $0.30, not the (lower) recorded bar spreads; those are a sensitivity check.
  const SPREAD = APP_SPREAD;
  const SENSITIVITY_SPREAD = Math.round(data.spread.p75 * 100) / 100;
  const lastTime = Math.max(...Object.values(data.bars).map((b) => b!.at(-1)!.time));
  const charts = prepareCharts(data.bars, lastTime + 86400 * 8);
  const m15 = charts["15m"]!;
  const start = m15.bars[WARMUP].time;
  const end = m15.bars[m15.closed - 1].time;
  const holdoutFrom = start + HOLDOUT_FROM_SHARE * (end - start);
  console.log(`MT5 ${data.server}: ${day(start)} → ${day(end)}, holdout from ${day(holdoutFrom)}, spread $${SPREAD} (recorded p75 $${SENSITIVITY_SPREAD}, p50 $${data.spread.p50.toFixed(2)})`);

  const strategies = Object.keys(MODULES) as StrategyId[];
  const all: Simulated[] = [];
  const perStrategy = new Map<StrategyId, Simulated[]>();
  for (const s of strategies) {
    const tfs = MODULES[s].timeframes.filter((tf) => tf !== "1m" && charts[tf]);
    const t1 = performance.now();
    const sims = simulateAll(historicalCandidates(s, tfs, charts, SPREAD, WARMUP), charts, "fixed");
    perStrategy.set(s, sims);
    all.push(...sims);
    console.log(`  ${s}: ${sims.length} setups (${((performance.now() - t1) / 1000).toFixed(1)}s)`);
  }

  // A: the original engine = every Strict Trend setup. B: the multi-regime engine's signals (book.ts).
  const A = trades(perStrategy.get("strict-trend")!);
  const B = trades(replayBook(all, charts, SPREAD));

  // Forward test (docs/forward-validation-plan.md): FORWARD_FROM=YYYY-MM-DD evaluates only trades
  // triggered on or after that date, per family, each family replayed as its OWN book.
  if (process.env.FORWARD_FROM) {
    forwardReport(process.env.FORWARD_FROM, all, perStrategy.get("strict-trend")!, charts, SPREAD);
    return;
  }
  const inHoldout = (t: Trade) => t.setup.triggerBarTime >= holdoutFrom;
  const groups: Record<string, (r: Regime) => boolean> = {
    "C. Trend (B in TRENDING)": (r) => r === "trending",
    "D. Range (B in RANGING)": (r) => r === "ranging",
    "E. Breakout + reversal (B in BREAKOUT / REVERSAL)": (r) => r === "breakout" || r === "reversal",
    "B in HIGH VOLATILITY": (r) => r === "high-volatility",
  };
  const row = (label: string, ts: Trade[]) => ({ label, all: stats(ts), dev: stats(ts.filter((t) => !inHoldout(t))), holdout: stats(ts.filter(inHoldout)) });
  const rows = [
    row("A. Original engine (every Strict Trend setup)", A),
    row("B. Multi-regime engine v2 (primary signals, guards on)", B),
    ...Object.entries(groups).map(([label, f]) => row(label, B.filter((t) => f(t.setup.regime)))),
  ];
  const byStrategyB = Object.fromEntries(strategies.map((s) => [s, row(s, B.filter((t) => t.setup.strategy === s))]));

  // Sensitivity: the same systems priced with the recorded 75th-percentile bar spread (doesn't decide activation).
  const sensAll: Simulated[] = [];
  const sensStrict: Simulated[] = [];
  for (const s of strategies) {
    const tfs = MODULES[s].timeframes.filter((tf) => tf !== "1m" && charts[tf]);
    const sims = simulateAll(historicalCandidates(s, tfs, charts, SENSITIVITY_SPREAD, WARMUP), charts, "fixed");
    sensAll.push(...sims);
    if (s === "strict-trend") sensStrict.push(...sims);
  }
  const sensitivity = {
    spread: SENSITIVITY_SPREAD,
    A: stats(trades(sensStrict).filter(inHoldout)),
    B: stats(trades(replayBook(sensAll, charts, SENSITIVITY_SPREAD)).filter(inHoldout)),
  };

  // Walk-forward: equal time folds over the whole tested period.
  const foldLen = (end - start) / FOLDS;
  const folds = Array.from({ length: FOLDS }, (_, k) => {
    const lo = start + k * foldLen;
    const hi = lo + foldLen;
    const f = (ts: Trade[]) => stats(ts.filter((t) => t.setup.triggerBarTime >= lo && t.setup.triggerBarTime < hi));
    return { from: day(lo), to: day(hi), A: f(A), B: f(B) };
  });

  // Activation criteria (docs/multi-regime-validation.md), on the holdout.
  const a = rows[0].holdout;
  const b = rows[1].holdout;
  const criteria = [
    { name: "At least 60 holdout trades", pass: b.trades >= 60, value: `${b.trades}` },
    { name: "Net expectancy > 0 R", pass: (b.expectancy ?? -1) > 0, value: `${b.expectancy ?? "—"}` },
    { name: "Profit factor ≥ 1.15", pass: (b.profitFactor ?? 0) >= 1.15, value: `${b.profitFactor ?? "—"}` },
    {
      name: "Expectancy not below A's by more than 0.05 R",
      pass: (b.expectancy ?? -Infinity) >= (a.expectancy ?? 0) - 0.05,
      value: `B ${b.expectancy ?? "—"} vs A ${a.expectancy ?? "—"}`,
    },
    {
      name: "Max drawdown ≤ max(1.5 × A's, 15 R)",
      pass: b.maxDrawdownR <= Math.max(1.5 * a.maxDrawdownR, 15),
      value: `B ${b.maxDrawdownR} vs limit ${Math.max(1.5 * a.maxDrawdownR, 15).toFixed(2)}`,
    },
    { name: "Expectancy > 0 in at least 4 of 6 folds", pass: folds.filter((f) => (f.B.expectancy ?? -1) > 0).length >= 4, value: `${folds.filter((f) => (f.B.expectancy ?? -1) > 0).length} of 6` },
  ];
  const passed = criteria.every((c) => c.pass);

  const breakdowns = {
    A: { side: bySide(A.filter(inHoldout)), tf: byTf(A.filter(inHoldout)), session: bySession(A.filter(inHoldout)) },
    B: { side: bySide(B.filter(inHoldout)), tf: byTf(B.filter(inHoldout)), session: bySession(B.filter(inHoldout)) },
  };
  const report = {
    generatedAt: new Date().toISOString(),
    source: `MT5 ${data.server} XAUUSD`,
    fetchedAt: data.fetchedAt,
    period: { from: day(start), to: day(end), holdoutFrom: day(holdoutFrom) },
    spread: { used: SPREAD, recordedP75: SENSITIVITY_SPREAD, ...data.spread },
    costs: { commission: COSTS.commission, slippage: COSTS.slippage },
    offsets: data.offsetSources,
    guard: GUARD_CONFIG,
    rows,
    byStrategyB,
    folds,
    breakdowns,
    criteria,
    passed,
    sensitivity,
    seconds: Math.round((performance.now() - t0) / 1000),
  };
  if (process.env.DEV_ONLY) {
    writeFileSync(new URL(".backtest-data/mt5-dev-report.json", ROOT), JSON.stringify(report, null, 1));
    console.log(`DEV_ONLY done in ${report.seconds}s (.backtest-data/mt5-dev-report.json).`);
    return;
  }
  writeFileSync(new URL(".backtest-data/mt5-report.json", ROOT), JSON.stringify(report, null, 1));
  writeFileSync(new URL("docs/multi-regime-backtest.md", ROOT), markdown(report));
  // The dashboard's summary: holdout numbers only, per system and per strategy inside B.
  const slim = (s: Stats) => ({ trades: s.trades, winRate: s.winRate, profitFactor: s.profitFactor, expectancy: s.expectancy, maxDrawdownR: s.maxDrawdownR });
  writeFileSync(
    new URL("lib/signal/multi/performance.json", ROOT),
    JSON.stringify(
      {
        source: report.source,
        period: report.period,
        spread: SPREAD,
        passed,
        original: slim(a),
        multi: slim(b),
        byStrategy: Object.fromEntries(strategies.map((s) => [s, slim(byStrategyB[s].holdout)])),
        byRegime: Object.fromEntries(rows.slice(2).map((r) => [r.label, slim(r.holdout)])),
      },
      null,
      1,
    ) + "\n",
  );
  console.log(`Done in ${report.seconds}s. Activation criteria ${passed ? "PASSED" : "NOT met"}.`);
  for (const c of criteria) console.log(`  ${c.pass ? "PASS" : "FAIL"}  ${c.name}: ${c.value}`);
}

const f = (v: number | null, pct = false) => (v === null ? "—" : pct ? `${Math.round(v * 100)}%` : v.toFixed(2));
const HEAD = "| | Trades | Win | PF | Exp. net R | Exp. gross R | Avg R:R | Max DD R | Max loss streak |\n|---|---|---|---|---|---|---|---|---|";
const line = (label: string, s: Stats) =>
  `| ${label} | ${s.trades} | ${f(s.winRate, true)} | ${f(s.profitFactor)} | ${f(s.expectancy)} | ${f(s.grossExpectancy)} | ${f(s.avgPlannedRR)} | ${s.maxDrawdownR.toFixed(2)} | ${s.maxConsecutiveLosses} |`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function markdown(r: any): string {
  const tbl = (rows: { label: string }[], pick: string) => [HEAD, ...rows.map((x: any) => line(x.label, x[pick]))].join("\n");
  const bd = (b: Record<string, Stats>) => [HEAD, ...Object.entries(b).map(([k, s]) => line(k, s))].join("\n");
  return `# Multi-regime engine — MT5 backtest

Generated by \`scripts/backtest/mt5-backtest.mts\` on ${r.generatedAt.slice(0, 16).replace("T", " ")} UTC from **${r.source}** history
(downloaded ${r.fetchedAt.slice(0, 10)}), ${r.period.from} → ${r.period.to}. Protocol and criteria: [multi-regime-validation.md](multi-regime-validation.md),
written before this ran. **Nothing was fitted to this data. Past results don't predict future results.**

- Broker server time converted to UTC per week (${Object.entries(r.offsets).map(([k, v]) => `${v} weeks ${k}`).join(", ")}).
- Spread in every entry: $${r.spread.used.toFixed(2)}, the app's assumed spread (the recorded M5 bar spreads are lower: median $${r.spread.p50.toFixed(2)},
  75th percentile $${r.spread.recordedP75.toFixed(2)}, 95th $${r.spread.p95.toFixed(2)}; MT5 records a bar's minimum spread, so they understate it).
  Commission $${r.costs.commission.toFixed(2)}/oz + slippage $${r.costs.slippage.toFixed(2)}/oz per trade. Stop checked before target in every bar.
- B = the primary engine's signals exactly as the live book makes them (book.ts): one decision per trigger moment, loss guard
  (${r.guard.maxDailyLossR}R a day, ${r.guard.maxConsecutiveLosses} losses in a row), no opposite-side signal while one is open, at most ${r.guard.maxOpenTrades} open.
- A = every setup of the original Strict Trend engine (5m–1D; its 1m chart isn't tested).
- Holdout (out-of-sample) = trades triggered from ${r.period.holdoutFrom}. Fixed exits (the setup's own stop and target).

## Activation criteria (holdout): ${r.passed ? "**PASSED**" : "**NOT MET — the original engine stays primary**"}

| Criterion | Result | |
|---|---|---|
${r.criteria.map((c: any) => `| ${c.name} | ${c.value} | ${c.pass ? "pass" : "**fail**"} |`).join("\n")}

## Holdout (out-of-sample)

${tbl(r.rows, "holdout")}

### Sensitivity: priced with the recorded 75th-percentile spread ($${r.sensitivity.spread.toFixed(2)}) — doesn't decide activation

${[HEAD, line("A. Original engine", r.sensitivity.A), line("B. Multi-regime engine v2", r.sensitivity.B)].join("\n")}

## Development period (first 60%)

${tbl(r.rows, "dev")}

## Whole period

${tbl(r.rows, "all")}

## Walk-forward (${r.folds.length} equal folds, fixed rules)

| Fold | A trades | A exp. R | A PF | B trades | B exp. R | B PF |
|---|---|---|---|---|---|---|
${r.folds.map((x: any) => `| ${x.from} → ${x.to} | ${x.A.trades} | ${f(x.A.expectancy)} | ${f(x.A.profitFactor)} | ${x.B.trades} | ${f(x.B.expectancy)} | ${f(x.B.profitFactor)} |`).join("\n")}

## B by strategy (holdout)

${[HEAD, ...Object.values(r.byStrategyB).map((x: any) => line(x.label, x.holdout))].join("\n")}

## Holdout by direction, timeframe and session

### A by direction
${bd(r.breakdowns.A.side)}

### B by direction
${bd(r.breakdowns.B.side)}

### A by timeframe
${bd(r.breakdowns.A.tf)}

### B by timeframe
${bd(r.breakdowns.B.tf)}

### B by session (UTC, DST-aware London / New York)
${bd(r.breakdowns.B.session)}

## Not covered

- Forward testing on live MT5 data (only possible from now on: the engine's signals are recorded by its own book each run).
- The 1m chart. Broker-specific spread spikes beyond the recorded bar spreads; requotes.
- News blackout uses the release calendar, which starts in 2026: earlier triggers aren't news-filtered.
`;
}

/** Fingerprint of the engine's code: any change restarts the forward period (line endings normalized). */
export function engineFingerprint(): string {
  const dirs = ["lib/signal/multi", "lib/signal/setups"];
  const hash = createHash("sha256");
  for (const dir of dirs) {
    for (const f of readdirSync(new URL(`${dir}/`, ROOT)).filter((x) => x.endsWith(".ts")).sort()) {
      hash.update(`${dir}/${f}\n`);
      hash.update(readFileSync(new URL(`${dir}/${f}`, ROOT), "utf8").replace(/\r\n/g, "\n"));
    }
  }
  return hash.digest("hex").slice(0, 16);
}

function forwardReport(fromDay: string, all: Simulated[], strict: Simulated[], charts: Parameters<typeof replayBook>[1], spread: number) {
  const from = Date.parse(`${fromDay}T00:00:00Z`) / 1000;
  const fwd = (ts: Trade[]) => ts.filter((t) => t.setup.triggerBarTime >= from);
  const book = (filter: (x: Simulated) => boolean) => fwd(trades(replayBook(all.filter(filter), charts, spread)));
  const regimeOf = (x: Simulated) => x.candidate.setup.regime;
  const families: Record<string, Trade[]> = {
    "A. Original engine (every Strict Trend setup)": fwd(trades(strict)),
    "B. Multi-regime engine (full book)": fwd(trades(replayBook(all, charts, spread))),
    "Range family (own book: RANGING-regime setups)": book((x) => regimeOf(x) === "ranging"),
    "Breakout + Reversal family (own book)": book((x) => regimeOf(x) === "breakout" || regimeOf(x) === "reversal"),
    "Trend family (own book: TRENDING-regime setups)": book((x) => regimeOf(x) === "trending"),
    "FVG alone (own book)": book((x) => x.candidate.setup.strategy === "fvg"),
  };
  const month = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 7);
  const out = Object.fromEntries(
    Object.entries(families).map(([label, ts]) => {
      const months = [...new Set(ts.map((t) => month(t.setup.triggerBarTime)))].sort();
      return [
        label,
        {
          all: stats(ts),
          buy: stats(ts.filter((t) => t.setup.side === "long")),
          sell: stats(ts.filter((t) => t.setup.side === "short")),
          byRegime: Object.fromEntries(["trending", "ranging", "breakout", "reversal", "high-volatility"].map((r) => [r, stats(ts.filter((t) => t.setup.regime === r))])),
          byMonth: Object.fromEntries(months.map((m) => [m, stats(ts.filter((t) => month(t.setup.triggerBarTime) === m))])),
        },
      ];
    }),
  );
  const fingerprint = engineFingerprint();
  const report = { generatedAt: new Date().toISOString(), forwardFrom: fromDay, engineFingerprint: fingerprint, spread, families: out };
  writeFileSync(new URL(".backtest-data/forward-report.json", ROOT), JSON.stringify(report, null, 1));
  console.log(`Forward test from ${fromDay} (engine fingerprint ${fingerprint}):`);
  for (const [label, r] of Object.entries(out)) {
    const a = r.all;
    console.log(`  ${label}: ${a.trades} trades, PF ${a.profitFactor ?? "—"}, exp ${a.expectancy ?? "—"} R, BUY ${r.buy.trades}/${r.buy.expectancy ?? "—"} R, SELL ${r.sell.trades}/${r.sell.expectancy ?? "—"} R, months ${Object.keys(r.byMonth).length}`);
  }
  console.log("Full report: .backtest-data/forward-report.json. Judge it only with the criteria in docs/forward-validation-plan.md.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
