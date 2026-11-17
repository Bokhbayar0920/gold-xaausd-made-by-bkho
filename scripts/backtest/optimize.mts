// Development-period analysis (docs/optimization-protocol.md): MT5 2023-08 → 2025-07 ONLY (the holdout
// is cut off before anything is computed). Rejection audit per strategy, win-rate diagnostics and exit-rule
// comparisons, with stops / targets on 1-minute bars and costs included.
//
//   npm run optimize:dev                 (writes .backtest-data/optimize-dev.json and prints the tables)
import { writeFileSync } from "node:fs";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import { historicalCandidates, prepareCharts, replayBookTrades, simulateManagedAll, stats, type Simulated, type Stats, type Trade } from "../../lib/signal/multi/backtest.ts";
import { EXIT_CONFIG, FIXED_EXITS, GUARD_CONFIG, MODULES, OPTIMIZATION } from "../../lib/signal/multi/config.ts";
import { routeRejection } from "../../lib/signal/multi/router.ts";
import { sessionLabel } from "../../lib/signal/multi/sessions.ts";
import type { StrategyId } from "../../lib/signal/multi/types.ts";
import { validateSetup } from "../../lib/signal/multi/validate.ts";
import { loadMt5Dev } from "./data.mts";

const ROOT = new URL("../../", import.meta.url);
const SPREAD = 0.3;
const WARMUP = 300;
const STRATEGIES = Object.keys(MODULES) as StrategyId[];

/** A rejection reason as a category (routing / validation text from router.ts and validate.ts). */
function category(reason: string): string {
  if (/isn't used in|setups aren't used in|Only Strict Trend's continuation/.test(reason)) return "routing: regime";
  if (/^Against the/.test(reason)) return "routing: against the regime's direction";
  if (/Reward-to-risk .* is under/.test(reason)) return "R:R under 2";
  if (/After .* commission and slippage/.test(reason)) return "net R:R under 1.5";
  if (/Spread .* of the .* risk/.test(reason)) return "spread over 15% of risk";
  if (/news window/.test(reason)) return "news window";
  if (/not in the middle/.test(reason)) return "mid-range entry";
  if (/High volatility/.test(reason)) return "high-volatility candle";
  if (/target isn't on the profit side|No positive risk|isn't a number/.test(reason)) return "invalid levels";
  return `other: ${reason.slice(0, 40)}`;
}

const trades = (sims: Simulated[]) => sims.map((x) => x.trade).filter((t): t is Trade => t !== null);
const slim = (s: Stats) => ({
  n: s.trades,
  win: s.winRate,
  pf: s.profitFactor,
  exp: s.expectancy,
  avgWin: s.avgWinR,
  avgLoss: s.avgLossR,
  dd: s.maxDrawdownR,
  hold: s.avgHoldHours,
  exits: s.exits,
});
const line = (label: string, s: Stats) =>
  `${label.padEnd(46)} n=${String(s.trades).padStart(5)} win=${s.winRate === null ? "  —" : `${Math.round(s.winRate * 100)}%`.padStart(4)} pf=${String(s.profitFactor ?? "—").padStart(5)} exp=${String(s.expectancy ?? "—").padStart(6)} dd=${String(s.maxDrawdownR).padStart(6)} hold=${String(s.avgHoldHours ?? "—").padStart(6)}h`;

async function main() {
  const t0 = performance.now();
  const { bars, minutes, cut, server } = loadMt5Dev();
  const charts = prepareCharts(bars, cut + 8 * 86400);
  console.log(`MT5 ${server} development data up to ${new Date(cut * 1000).toISOString().slice(0, 10)} (holdout cut off), ${minutes.time.length} 1-minute bars`);

  // Sections 1-3 describe the EXISTING engine (filters off); section 4 compares the variants.
  Object.assign(OPTIMIZATION, { asiaTrendBlock: false, dailyAlignment: false });
  const list = STRATEGIES.flatMap((s) => historicalCandidates(s, MODULES[s].timeframes.filter((tf) => tf !== "1m" && charts[tf]), charts, SPREAD, WARMUP));
  const fixed = simulateManagedAll(list, charts, minutes, FIXED_EXITS);
  console.log(`${list.length} candidates simulated (${((performance.now() - t0) / 1000).toFixed(0)}s)`);

  // 1. Rejection audit: why each candidate didn't become a signal, and how such trades would have done.
  const bookFixed = replayBookTrades(fixed, charts, SPREAD);
  const takenIds = new Set(bookFixed.map((x) => x.candidate.setup.id));
  const audit: Record<string, Record<string, Trade[] & { count?: number }>> = {};
  const counts: Record<string, Record<string, number>> = {};
  for (const sim of fixed) {
    const s = sim.candidate.setup;
    const route = routeRejection(s);
    const problems = route ? [route] : validateSetup(s, SPREAD);
    const cat = problems.length ? category(problems[0]) : takenIds.has(s.id) ? "SIGNAL (taken by the book)" : "valid, not taken (same move / conflict / guard / ranking)";
    counts[s.strategy] ??= {};
    counts[s.strategy][cat] = (counts[s.strategy][cat] ?? 0) + 1;
    audit[s.strategy] ??= {};
    (audit[s.strategy][cat] ??= []).push(...(sim.trade ? [sim.trade] : []));
  }
  console.log("\n== Rejection audit (development data, fixed exits on 1-minute bars, net of costs) ==");
  const auditOut: Record<string, Record<string, ReturnType<typeof slim> & { candidates: number }>> = {};
  for (const strategy of STRATEGIES) {
    console.log(`\n${strategy}`);
    auditOut[strategy] = {};
    for (const [cat, n] of Object.entries(counts[strategy] ?? {}).sort((a, b) => b[1] - a[1])) {
      const st = stats(audit[strategy][cat] ?? []);
      auditOut[strategy][cat] = { candidates: n, ...slim(st) };
      console.log(`  ${String(n).padStart(5)}  ${line(cat, st)}`);
    }
  }

  // 2. Win-rate diagnostics on every routed + valid candidate (fixed exits).
  const valid = fixed.filter((x) => !routeRejection(x.candidate.setup) && validateSetup(x.candidate.setup, SPREAD).length === 0);
  const vt = trades(valid);
  const group = (label: string, key: (t: Trade) => string) => {
    console.log(`\n-- valid candidates by ${label}`);
    const keys = [...new Set(vt.map(key))].sort();
    const out: Record<string, ReturnType<typeof slim>> = {};
    for (const k of keys) {
      const st = stats(vt.filter((t) => key(t) === k));
      out[k] = slim(st);
      console.log(`  ${line(k, st)}`);
    }
    return out;
  };
  const lateness = (t: Trade) => {
    const chart = charts[t.setup.tf]!;
    const sim = valid.find((x) => x.candidate.setup.id === t.setup.id)!;
    const x = chart.pair[t.setup.side];
    const i = sim.candidate.index;
    const v = x.atr[i] > 0 ? Math.abs(x.b[i].close - x.ema20[i]) / x.atr[i] : NaN;
    return !Number.isFinite(v) ? "?" : v < 0.5 ? "a <0.5 ATR from 20-EMA" : v < 1 ? "b 0.5-1 ATR" : v < 2 ? "c 1-2 ATR" : "d >2 ATR (late)";
  };
  const diagnostics = {
    side: group("side", (t) => t.setup.direction),
    strategySide: group("strategy and side", (t) => `${t.setup.strategy} ${t.setup.direction}`),
    strategyRegime: group("strategy and regime", (t) => `${t.setup.strategy} @ ${t.setup.regime}`),
    session: group("session", (t) => sessionLabel(t.setup.triggerBarTime)),
    tf: group("timeframe", (t) => t.setup.tf),
    lateness: group("entry distance from the 20-EMA", lateness),
    rangePosition: group("range position (range trades)", (t) =>
      t.setup.regime !== "ranging" || t.setup.rangePosition === undefined ? "n/a" : t.setup.rangePosition <= 0.15 ? "a ≤15%" : t.setup.rangePosition <= 0.25 ? "b 15-25%" : "c 25-35%",
    ),
  };

  // 3. Exit rules: the book (the engine's actual signals) with fixed exits vs each rule vs all rules.
  console.log("\n== Exit rules on the engine's signals (book), development data ==");
  const variants: Record<string, typeof EXIT_CONFIG.rules> = {
    "fixed (existing)": FIXED_EXITS,
    "+ break-even": { ...FIXED_EXITS, breakEven: true },
    "+ profit lock": { ...FIXED_EXITS, profitLock: true },
    "+ trailing": { ...FIXED_EXITS, trail: true },
    "+ early profit exit": { ...FIXED_EXITS, earlyProfit: true },
    "+ retracement exit": { ...FIXED_EXITS, retracement: true },
    "+ invalidation exit": { ...FIXED_EXITS, invalidation: true },
    "+ time exit": { ...FIXED_EXITS, time: true },
    "all rules": EXIT_CONFIG.rules,
  };
  const exitsOut: Record<string, ReturnType<typeof slim>> = {};
  for (const [label, rules] of Object.entries(variants)) {
    const sims = label.startsWith("fixed") ? fixed : simulateManagedAll(list, charts, minutes, rules);
    const st = stats(trades(replayBookTrades(sims, charts, SPREAD)));
    exitsOut[label] = slim(st);
    console.log(`  ${line(label, st)}  exits ${JSON.stringify(st.exits)}`);
  }
  // 4. Engine variants (filters and book limits), fixed exits; then exit rules on the chosen variant.
  console.log("\n== Engine variants on the development data (book, fixed exits) ==");
  const saved = { opt: { asiaTrendBlock: true, dailyAlignment: true }, guard: { ...GUARD_CONFIG } };
  const variantsOut: Record<string, ReturnType<typeof slim>> = {};
  const run = (label: string, opt: Partial<typeof OPTIMIZATION>, guard: Partial<typeof GUARD_CONFIG>, sims: Simulated[] = fixed) => {
    Object.assign(OPTIMIZATION, saved.opt, opt);
    Object.assign(GUARD_CONFIG, saved.guard, guard);
    const st = stats(trades(replayBookTrades(sims, charts, SPREAD)));
    variantsOut[label] = slim(st);
    console.log(`  ${line(label, st)}  exits ${JSON.stringify(st.exits)}`);
  };
  const none = { asiaTrendBlock: false, dailyAlignment: false };
  run("existing (no filters, streak 4/24h, max open 2)", none, {});
  run("+ Asia block", { ...none, asiaTrendBlock: true }, {});
  run("+ daily alignment", { ...none, dailyAlignment: true }, {});
  run("+ both filters", {}, {});
  run("+ both, max open 3", {}, { maxOpenTrades: 3 });
  run("+ both, max open 3, streak 6/24h", {}, { maxOpenTrades: 3, maxConsecutiveLosses: 6 });
  run("+ both, max open 3, streak 6/12h", {}, { maxOpenTrades: 3, maxConsecutiveLosses: 6, streakCooldownHours: 12 });
  run("+ both, max open 3, streak 8/12h", {}, { maxOpenTrades: 3, maxConsecutiveLosses: 8, streakCooldownHours: 12 });
  run("+ both, max open 3, no streak guard", {}, { maxOpenTrades: 3, maxConsecutiveLosses: 1000 });
  console.log("\n-- exit rules on '+ both, max open 3, streak 6/12h'");
  for (const [label, rules] of Object.entries(variants)) {
    const sims = label.startsWith("fixed") ? fixed : simulateManagedAll(list, charts, minutes, rules);
    run(`exits: ${label}`, {}, { maxOpenTrades: 3, maxConsecutiveLosses: 6, streakCooldownHours: 12 }, sims);
  }
  Object.assign(OPTIMIZATION, saved.opt);
  Object.assign(GUARD_CONFIG, saved.guard);
  writeFileSync(new URL(".backtest-data/optimize-dev.json", ROOT), JSON.stringify({ cut, audit: auditOut, diagnostics, exits: exitsOut, variants: variantsOut }, null, 1));
  console.log(`\nDone in ${((performance.now() - t0) / 1000).toFixed(0)}s.`);
  void TIMEFRAME_SECONDS;
  void (null as unknown as ChartTimeframe);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
