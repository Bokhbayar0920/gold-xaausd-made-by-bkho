/**
 * The multi-strategy view at one moment: every chart's regime, every enabled module's setups and
 * zones, and the decision. Pure: candles in, MultiState out (the server feeds it MT5 data only).
 *
 * Indicators are built once per chart and shared (context.ts); each module scans each of its
 * charts once; nothing reads the forming bar.
 */
import { CHART_TIMEFRAMES, TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import { DIRECTION_TIMEFRAME } from "../setups/engine";
import { asianRangeModule } from "./asian-range";
import { EXIT_PROFILES, GUARD_CONFIG, MODULES, MULTI_CONFIG, STRATEGY_NAMES, type ExitProfile } from "./config";
import { manageTrade } from "./exits";
import { buildPair, lastClosedIndex } from "./context";
import { guardAt, runBook, toBookEntry, trackTrade, type BookEntry } from "./book";
import { better, decide, qualityTier } from "./decide";
import { earlySetups, type SeenTrigger } from "./early";
import { annotate } from "./filters";
import { fvgModule } from "./fvg";
import { liquiditySweepModule } from "./liquidity-sweep";
import { meanReversionModule } from "./mean-reversion";
import { readingAt, regimeSeries } from "./regime";
import { label, routedIn } from "./router";
import type { ChartInput, StrategyModule } from "./setup";
import { strictTrendModule } from "./strict-trend";
import type { Bars, Candidate, EngineMode, GuardState, ModuleStatus, MultiDecision, MultiState, RegimeReading, StrategyId, StrategySetup, Zone } from "./types";
import { volatilityExpansionModule } from "./volatility-expansion";

export const MODULE_IMPLS: Record<StrategyId, StrategyModule> = {
  "strict-trend": strictTrendModule,
  fvg: fvgModule,
  "liquidity-sweep": liquiditySweepModule,
  "asian-range": asianRangeModule,
  "mean-reversion": meanReversionModule,
  "volatility-expansion": volatilityExpansionModule,
};

/** Which modules run and alert (config.ts MODULES, possibly overridden by the server's environment). */
export interface ModuleFlags {
  enabled: Record<StrategyId, boolean>;
  alerts: Record<StrategyId, boolean>;
  live: boolean;
  /** Exit management profile (config.ts EXIT_PROFILES; default "fixed"). */
  exitProfile?: ExitProfile;
}

export const DEFAULT_FLAGS: ModuleFlags = {
  enabled: Object.fromEntries(Object.entries(MODULES).map(([k, v]) => [k, v.enabled])) as Record<StrategyId, boolean>,
  alerts: Object.fromEntries(Object.entries(MODULES).map(([k, v]) => [k, v.alerts])) as Record<StrategyId, boolean>,
  live: MULTI_CONFIG.live,
};

/** Every chart prepared once: indicators, regime series, closed bars. */
export function prepareCharts(bars: Bars, nowSec: number): Partial<Record<ChartTimeframe, ChartInput>> {
  const charts: Partial<Record<ChartTimeframe, ChartInput>> = {};
  for (const tf of CHART_TIMEFRAMES) {
    const b = bars[tf];
    if (!b || b.length < 60) continue;
    const closed = lastClosedIndex(b, TIMEFRAME_SECONDS[tf], nowSec) + 1;
    if (closed < 60) continue;
    const pair = buildPair(b);
    charts[tf] = { tf, bars: b, pair, regime: regimeSeries(pair.long, closed), closed };
  }
  return charts;
}

/** All candidates of one module on one chart from bar `from` on. */
export function scanModule(
  strategy: StrategyId,
  tf: ChartTimeframe,
  charts: Partial<Record<ChartTimeframe, ChartInput>>,
  spread: number,
  from: number,
): { candidates: Candidate[]; zones: Zone[] } {
  const chart = charts[tf];
  if (!chart) return { candidates: [], zones: [] };
  const htfTf = DIRECTION_TIMEFRAME[tf];
  const htf = htfTf ? charts[htfTf] : undefined;
  return MODULE_IMPLS[strategy].scan({ ...chart, htf, from: Math.max(0, from), spread });
}

export interface EvaluateInput {
  bars: Bars;
  now: Date;
  spread: number;
  flags?: ModuleFlags;
  /** Which engine is the dashboard's headline on this server (labels the state; default "legacy"). */
  engine?: EngineMode;
}

/**
 * Closed bars each chart is scanned over: at least MULTI_CONFIG.lookbackBars and at least 30 hours
 * (so the loss guard sees a whole trading day of the engine's own signals on the fast charts).
 */
export const lookbackFor = (tf: ChartTimeframe) => Math.max(MULTI_CONFIG.lookbackBars, Math.ceil((30 * 3600) / TIMEFRAME_SECONDS[tf]));

export function evaluateMulti({ bars, now, spread, flags = DEFAULT_FLAGS, engine = "legacy" }: EvaluateInput): MultiState {
  const nowSec = Math.floor(now.getTime() / 1000);
  const profile: ExitProfile = flags.exitProfile ?? "fixed";
  const rules = EXIT_PROFILES[profile];
  const charts = prepareCharts(bars, nowSec);
  const regimes: RegimeReading[] = CHART_TIMEFRAMES.map((tf) => {
    const c = charts[tf];
    return c ? readingAt(tf, c.regime, c.closed - 1) : readingAt(tf, { regime: [], raw: [], dir: [], held: [], adx: [], slope: [], atrRatio: [], bwPct: [], structure: [], met: [], total: [], items: [] }, -1);
  });
  const current = new Map(regimes.map((r) => [r.tf, r]));

  const zones: Zone[] = [];
  const entries: BookEntry[] = [];
  const seenTriggers: SeenTrigger[] = [];
  const fresh: StrategySetup[] = [];
  const modules: ModuleStatus[] = [];
  for (const strategy of Object.keys(MODULE_IMPLS) as StrategyId[]) {
    const cfg = MODULES[strategy];
    const enabled = flags.enabled[strategy];
    const eligibleTfs = cfg.timeframes.filter((tf) => current.get(tf)?.data && routedIn(strategy, current.get(tf)!.regime));
    if (!enabled) {
      modules.push({ strategy, name: STRATEGY_NAMES[strategy], enabled, alerts: false, eligibleTfs: [], state: "disabled", note: "Switched off in the configuration." });
      continue;
    }
    for (const tf of cfg.timeframes) {
      const chart = charts[tf];
      if (!chart) continue;
      const { candidates: raw, zones: z } = scanModule(strategy, tf, charts, spread, chart.closed - lookbackFor(tf));
      zones.push(...z);
      const candidates = raw.map((c) => annotate(c, tf, charts));
      for (const c of candidates) {
        entries.push(profile === "fixed" ? toBookEntry(tf, c, chart.bars) : managedEntry(tf, c, chart, rules));
        seenTriggers.push({ tf, strategy, side: c.setup.side, index: c.index, id: c.setup.id });
        // Current: still running and recent enough to act on.
        if (c.outcome === null && c.index >= chart.closed - MULTI_CONFIG.freshBars) fresh.push(c.setup);
      }
    }
    const regimesHere = [...new Set(cfg.timeframes.flatMap((tf) => (current.get(tf)?.data ? [current.get(tf)!.regime] : [])))];
    modules.push({
      strategy,
      name: STRATEGY_NAMES[strategy],
      enabled,
      alerts: flags.alerts[strategy],
      eligibleTfs,
      state: eligibleTfs.length ? "active" : "inactive",
      note: eligibleTfs.length
        ? `Eligible on ${eligibleTfs.join(", ")}.`
        : `Not used in the current regimes of its charts (${regimesHere.map((r) => label(r)).join(", ") || "no data"}).`,
    });
  }

  // The engine's own signals over the loaded bars (the same replay as the backtest), its guard now,
  // and the signals still open.
  const book = runBook(entries, spread);
  const guard = guardAt(book.taken, nowSec);
  const open = book.taken.filter((x) => x.exitAt > nowSec);
  const tracked = open
    .map((x) => {
      const t = trackTrade(x, charts[x.tf]!.bars, charts[x.tf]!.closed);
      const chart = charts[x.tf]!;
      const s = x.candidate.setup;
      const m = manageTrade({ setup: s, x: chart.pair[s.side], regime: chart.regime, index: x.candidate.index, bars: chart.bars, period: TIMEFRAME_SECONDS[x.tf], closed: chart.closed }, rules);
      const d = s.side === "long" ? 1 : -1;
      return {
        ...t,
        stop: Math.round(d * m.state.stop * 100) / 100,
        phase: m.state.phase,
        breakEven: t.breakEven || m.state.phase !== "initial",
        trailStop: m.state.phase === "trail" ? Math.round(d * m.state.stop * 100) / 100 : t.trailStop,
        advice: m.pending?.reason ?? null,
        profile,
      };
    })
    .sort((a, b) => better(a.setup, b.setup));

  // What the dashboard explains: every open signal and every fresh setup through the decision.
  const display = decide([...open.map((x) => x.candidate.setup), ...fresh], spread, { guard });
  const primary = tracked[0]?.setup ?? null;
  const newSignals = open.filter((x) => x.candidate.index >= charts[x.tf]!.closed - MULTI_CONFIG.freshBars).map((x) => x.candidate.setup);
  const reasons = [...display.reasons];
  if (!primary && display.selected) {
    const skip = book.skipped.find((k) => k.id === display.selected!.id);
    reasons.unshift(skip ? `${display.selected.name} on ${display.selected.tf} wasn't signalled: ${skip.reason}` : `${display.selected.name} on ${display.selected.tf} is shown for context; it wasn't the engine's pick when it triggered.`);
  }
  if (primary) reasons.unshift(`Open signal: ${primary.name} ${primary.direction} on ${primary.tf} (${primary.regime}).`);
  const selected = primary ? (display.selected?.id === primary.id ? display.selected : primary) : null;
  const decision: MultiDecision = {
    ...display,
    verdict: selected ? selected.direction : "WAIT",
    selected,
    supporting: selected ? display.supporting.filter((s) => s.side === selected.side && s.id !== selected.id) : [],
    signals: newSignals,
    reasons,
    quality: selected ? qualityTier(selected) : null,
  };

  return {
    status: "ok",
    generatedAt: now.toISOString(),
    primary: current.get(MULTI_CONFIG.primaryTf) ?? null,
    regimes,
    modules,
    zones,
    decision,
    watchlist: earlySetups(charts, zones, seenTriggers),
    guard,
    tracked,
    engine,
    live: flags.live,
  };
}

/** A candidate's book entry under exit management (the backtest's rules, on the chart's closed bars). */
function managedEntry(tf: ChartTimeframe, c: Candidate, chart: ChartInput, rules: (typeof EXIT_PROFILES)[ExitProfile]): BookEntry {
  const s = c.setup;
  const m = manageTrade({ setup: s, x: chart.pair[s.side], regime: chart.regime, index: c.index, bars: chart.bars, period: TIMEFRAME_SECONDS[tf], closed: chart.closed }, rules);
  return { tf, candidate: c, at: chart.bars[c.index].time + TIMEFRAME_SECONDS[tf], exitAt: m.time ?? Infinity, resultR: m.netR };
}

const NO_GUARD = (): GuardState => ({
  blocked: false,
  reason: null,
  todayR: 0,
  lossStreak: 0,
  limits: { maxDailyLossR: GUARD_CONFIG.maxDailyLossR, maxConsecutiveLosses: GUARD_CONFIG.maxConsecutiveLosses },
});

/** The view when there's no real-time MT5 data: no signals at all, WAIT. */
export function unavailableMulti(now: Date, note: string, flags: ModuleFlags = DEFAULT_FLAGS, engine: EngineMode = "legacy"): MultiState {
  return {
    status: "unavailable",
    note,
    generatedAt: now.toISOString(),
    primary: null,
    regimes: [],
    modules: (Object.keys(MODULE_IMPLS) as StrategyId[]).map((strategy) => ({
      strategy,
      name: STRATEGY_NAMES[strategy],
      enabled: flags.enabled[strategy],
      alerts: flags.alerts[strategy],
      eligibleTfs: [],
      state: flags.enabled[strategy] ? "inactive" : "disabled",
      note: "No real-time MT5 data.",
    })),
    zones: [],
    decision: { verdict: "WAIT", selected: null, supporting: [], signals: [], rejected: [], conflicts: null, reasons: [note], quality: null },
    watchlist: [],
    guard: NO_GUARD(),
    tracked: [],
    engine,
    live: flags.live,
  };
}
