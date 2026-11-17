// ONE-TIME validation on the untouched period (docs/optimization-protocol.md): Dukascopy XAUUSD
// 2020-01-01 → 2023-07-31, existing engine vs the optimized engine (fixed exits, and quick-profit exits),
// stops / targets on 1-minute bars, costs included. Also reports the consumed MT5 holdout (transparency).
//
//   python -I scripts/backtest/fetch_dukascopy.py
//   npm run validate:duka                     → docs/optimization-validation.md, .backtest-data/validation.json
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import { bySession, byTf, historicalCandidates, prepareCharts, replayBookTrades, simulateManagedAll, stats, type Simulated, type Stats, type Trade } from "../../lib/signal/multi/backtest.ts";
import { EXISTING_ENGINE, EXISTING_GUARD, EXIT_PROFILES, GUARD_CONFIG, MODULES, OPTIMIZATION } from "../../lib/signal/multi/config.ts";
import type { MinuteSeries } from "../../lib/signal/multi/exits.ts";
import type { Bars, StrategyId } from "../../lib/signal/multi/types.ts";
import { loadDukascopy, loadMt5Dev, loadMt5Full } from "./data.mts";

const ROOT = new URL("../../", import.meta.url);
const STRATEGIES = Object.keys(MODULES) as StrategyId[];
const VALIDATION_FROM = Date.parse("2020-01-01T00:00:00Z") / 1000;
const OPTIMIZED = { ...OPTIMIZATION };
const OPTIMIZED_GUARD = { ...GUARD_CONFIG };

const trades = (sims: Simulated[]) => sims.map((x) => x.trade).filter((t): t is Trade => t !== null);

interface SystemResult {
  label: string;
  all: Stats;
  folds: { from: string; to: string; s: Stats }[];
  byStrategy: Record<string, Stats>;
  byRegime: Record<string, Stats>;
  bySide: Record<string, Stats>;
  bySession: Record<string, Stats>;
  byTf: Record<string, Stats>;
}

function evaluate(bars: Bars, minutes: MinuteSeries, spread: number, from: number, to: number) {
  const charts = prepareCharts(bars, to + 8 * 86400);
  const list = STRATEGIES.flatMap((s) => historicalCandidates(s, MODULES[s].timeframes.filter((tf) => tf !== "1m" && charts[tf]), charts, spread, 300)).filter(
    (x) => charts[x.tf]!.bars[x.candidate.index].time >= from,
  );
  const fixed = simulateManagedAll(list, charts, minutes, EXIT_PROFILES.fixed);
  const quick = simulateManagedAll(list, charts, minutes, EXIT_PROFILES["quick-profit"]);
  const systems: [string, typeof OPTIMIZATION, typeof GUARD_CONFIG, Simulated[]][] = [
    ["Existing engine", EXISTING_ENGINE, EXISTING_GUARD, fixed],
    ["Optimized (a): fixed exits", OPTIMIZED, OPTIMIZED_GUARD, fixed],
    ["Optimized (b): quick-profit exits", OPTIMIZED, OPTIMIZED_GUARD, quick],
  ];
  const foldLen = (to - from) / 6;
  const out: SystemResult[] = [];
  // The original Strict Trend engine (legacy primary): every one of its setups, fixed exits, no book.
  const strict = trades(fixed.filter((x) => x.candidate.setup.strategy === "strict-trend")).filter((t) => t.setup.triggerBarTime >= from);
  const byKey = (ts: Trade[], key: (t: Trade) => string) => Object.fromEntries([...new Set(ts.map(key))].sort().map((k) => [k, stats(ts.filter((t) => key(t) === k))]));
  out.push({
    label: "Original Strict Trend (legacy primary)",
    all: stats(strict),
    folds: Array.from({ length: 6 }, (_, k) => {
      const lo = from + k * foldLen;
      const hi = lo + foldLen;
      return { from: day(lo), to: day(hi), s: stats(strict.filter((t) => t.setup.triggerBarTime >= lo && t.setup.triggerBarTime < hi)) };
    }),
    byStrategy: byKey(strict, (t) => t.setup.strategy),
    byRegime: byKey(strict, (t) => t.setup.regime),
    bySide: byKey(strict, (t) => t.setup.direction),
    bySession: bySession(strict),
    byTf: byTf(strict),
  });
  for (const [label, opt, guard, sims] of systems) {
    Object.assign(OPTIMIZATION, opt);
    Object.assign(GUARD_CONFIG, guard);
    const ts = trades(replayBookTrades(sims, charts, spread)).filter((t) => t.setup.triggerBarTime >= from);
    const by = (key: (t: Trade) => string) => Object.fromEntries([...new Set(ts.map(key))].sort().map((k) => [k, stats(ts.filter((t) => key(t) === k))]));
    out.push({
      label,
      all: stats(ts),
      folds: Array.from({ length: 6 }, (_, k) => {
        const lo = from + k * foldLen;
        const hi = lo + foldLen;
        return { from: day(lo), to: day(hi), s: stats(ts.filter((t) => t.setup.triggerBarTime >= lo && t.setup.triggerBarTime < hi)) };
      }),
      byStrategy: by((t) => t.setup.strategy),
      byRegime: by((t) => t.setup.regime),
      bySide: by((t) => t.setup.direction),
      bySession: bySession(ts),
      byTf: byTf(ts),
    });
  }
  Object.assign(OPTIMIZATION, OPTIMIZED);
  Object.assign(GUARD_CONFIG, OPTIMIZED_GUARD);
  return out;
}

const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

function criteria(existing: Stats, opt: SystemResult) {
  const o = opt.all;
  const e = existing;
  return [
    { name: "1. Net expectancy > 0 and ≥ the existing engine's", pass: (o.expectancy ?? -1) > 0 && (o.expectancy ?? -1) >= (e.expectancy ?? 0), value: `${o.expectancy} vs ${e.expectancy}` },
    { name: "2. Profit factor ≥ 1.15", pass: (o.profitFactor ?? 0) >= 1.15, value: `${o.profitFactor}` },
    { name: "3. Trade count ≥ the existing engine's", pass: o.trades >= e.trades, value: `${o.trades} vs ${e.trades}` },
    { name: "4. Win rate ≥ existing + 5 points", pass: (o.winRate ?? 0) >= (e.winRate ?? 0) + 0.05 - 1e-9, value: `${o.winRate} vs ${e.winRate}` },
    { name: "5. Shorter average hold", pass: (o.avgHoldHours ?? Infinity) < (e.avgHoldHours ?? 0), value: `${o.avgHoldHours}h vs ${e.avgHoldHours}h` },
    { name: "6. Max drawdown ≤ 1.25 × existing", pass: o.maxDrawdownR <= 1.25 * e.maxDrawdownR, value: `${o.maxDrawdownR} vs limit ${(1.25 * e.maxDrawdownR).toFixed(2)}` },
    { name: "7. Expectancy > 0 in ≥ 4 of 6 folds", pass: opt.folds.filter((f) => (f.s.expectancy ?? -1) > 0).length >= 4, value: `${opt.folds.filter((f) => (f.s.expectancy ?? -1) > 0).length} of 6` },
  ];
}

const f2 = (v: number | null) => (v === null ? "—" : v.toFixed(2));
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const HEAD = "| | Trades | Win | PF | Exp. net R | Avg net win R | Avg net loss R | Max DD R | Avg hold h | TP | SL | Early / managed |\n|---|---|---|---|---|---|---|---|---|---|---|---|";
const row = (label: string, s: Stats) => {
  const tp = s.exits.target ?? 0;
  const sl = s.exits.stop ?? 0;
  return `| ${label} | ${s.trades} | ${pct(s.winRate)} | ${f2(s.profitFactor)} | ${f2(s.expectancy)} | ${f2(s.avgWinR)} | ${f2(s.avgLossR)} | ${s.maxDrawdownR.toFixed(2)} | ${s.avgHoldHours ?? "—"} | ${s.trades ? pct(tp) : "—"} | ${s.trades ? pct(sl) : "—"} | ${s.trades ? pct(Math.max(0, 1 - tp - sl)) : "—"} |`;
};
const table = (rs: SystemResult[]) => [HEAD, ...rs.map((r) => row(r.label, r.all))].join("\n");
const breakdown = (rs: SystemResult[], key: keyof SystemResult) =>
  rs.map((r) => `#### ${r.label}\n\n${[HEAD, ...Object.entries(r[key] as Record<string, Stats>).map(([k, s]) => row(k, s))].join("\n")}`).join("\n\n");

async function main() {
  const t0 = performance.now();
  const duka = loadDukascopy();
  // Entry spread: the larger of $0.30 and the median spread measured on the sampled Dukascopy days.
  const metaPath = new URL(".backtest-data/histdata/meta.json", ROOT);
  const sampled = existsSync(metaPath) ? (JSON.parse(readFileSync(metaPath, "utf8")).dukascopyMedianSpread as number | null) : null;
  duka.medianSpread = sampled ?? duka.medianSpread;
  const spread = Math.max(0.3, Math.round(duka.medianSpread * 100) / 100);
  console.log(`Validation data ${day(duka.from)} → ${day(duka.to)}, sampled median spread $${duka.medianSpread.toFixed(3)} → entry spread $${spread}`);
  const val = evaluate(duka.bars, duka.minutes, spread, VALIDATION_FROM, duka.to);
  // val[0] = original Strict Trend, val[1] = existing multi engine, val[2..3] = optimized (a), (b).
  const existing = val[1];
  const crit = val.slice(2).map((o) => ({ label: o.label, list: criteria(existing.all, o) }));
  for (const c of crit) {
    console.log(`${c.label}: ${c.list.every((x) => x.pass) ? "ALL CRITERIA MET" : "criteria NOT all met"}`);
    for (const x of c.list) console.log(`  ${x.pass ? "PASS" : "FAIL"} ${x.name}: ${x.value}`);
  }
  console.log(table(val));

  const mt5 = process.env.SMOKE ? loadMt5Dev() : loadMt5Full();
  const hold = evaluate(mt5.bars, mt5.minutes, 0.3, mt5.cut, mt5.bars["15m"]!.at(-1)!.time);
  console.log("\nConsumed MT5 holdout (transparency only):\n" + table(hold));

  const md = `# Optimization: validation on the untouched period

Generated by \`scripts/backtest/validate.mts\` (${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC). Protocol, decisions and criteria:
[optimization-protocol.md](optimization-protocol.md), all fixed before this run.

- **Validation data:** HistData.com XAUUSD 1-minute bid bars, converted from EST (UTC−5) to UTC, ${day(VALIDATION_FROM)} → ${day(duka.to)},
  never used before. (Dukascopy was planned, but it rate-limited the download; see the protocol amendment.)
  - Signal charts are built from the 1-minute bars.
  - Entry spread: $${spread.toFixed(2)} (the larger of $0.30 and the median spread on the sampled Dukascopy days, $${duka.medianSpread.toFixed(3)}).
  - Commission $0.07 + slippage $0.10 per trade on top.
- **Execution:** stops and targets on 1-minute bars, the stop first when one minute touches both. Management decisions
  at the signal bar's close fill at the next minute's open.
- **Wins:** a trade counts as a win only if its **net** result is above 0.
- "Early / managed" = exits other than the original target or initial stop: break-even, lock, trail, early profit,
  retracement, time and invalidation.

"Existing engine" is the multi-regime engine before this optimization. The original Strict Trend engine (the production
primary) is listed too.

## Criteria (optimized vs existing)

${crit
  .map((c) => `### ${c.label}: ${c.list.every((x) => x.pass) ? "**all met**" : "**not all met**"}\n\n| Criterion | Result | |\n|---|---|---|\n${c.list.map((x) => `| ${x.name} | ${x.value} | ${x.pass ? "pass" : "**fail**"} |`).join("\n")}`)
  .join("\n\n")}

## Results (validation period)

${table(val)}

### Walk-forward folds (net expectancy, R)

| Fold | ${val.map((r) => r.label).join(" | ")} |
|---|${val.map(() => "---").join("|")}|
${val[0].folds.map((f, k) => `| ${f.from} → ${f.to} | ${val.map((r) => `${f2(r.folds[k].s.expectancy)} (${r.folds[k].s.trades})`).join(" | ")} |`).join("\n")}

### By strategy
${breakdown(val, "byStrategy")}

### By market regime
${breakdown(val, "byRegime")}

### By direction
${breakdown(val, "bySide")}

### By session
${breakdown(val, "bySession")}

### By timeframe
${breakdown(val, "byTf")}

## Consumed MT5 holdout (${day(mt5.cut)} → end): transparency only, not used for any decision

${table(hold)}
`;
  if (process.env.SMOKE) {
    console.log("SMOKE run: nothing written.");
    return;
  }
  writeFileSync(new URL("docs/optimization-validation.md", ROOT), md);
  // The dashboard's performance table: this untouched-period validation (not the consumed holdout).
  const slim = (s: Stats) => ({ trades: s.trades, winRate: s.winRate, profitFactor: s.profitFactor, expectancy: s.expectancy, maxDrawdownR: s.maxDrawdownR, avgHoldHours: s.avgHoldHours });
  writeFileSync(
    new URL("lib/signal/multi/performance.json", ROOT),
    JSON.stringify(
      {
        source: "HistData XAUUSD 1-minute (untouched validation period)",
        period: { holdoutFrom: day(VALIDATION_FROM), to: day(duka.to) },
        spread,
        passed: crit[0].list.every((x) => x.pass),
        original: slim(val[0].all),
        multi: slim(val[2].all),
        byStrategy: Object.fromEntries(Object.entries(val[2].byStrategy).map(([k, s]) => [k, slim(s)])),
      },
      null,
      1,
    ) + "\n",
  );
  writeFileSync(new URL(".backtest-data/validation.json", ROOT), JSON.stringify({ spread, validation: val, criteria: crit, holdout: hold }, null, 1));
  console.log(`Done in ${((performance.now() - t0) / 1000).toFixed(0)}s → docs/optimization-validation.md`);
  void TIMEFRAME_SECONDS;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
