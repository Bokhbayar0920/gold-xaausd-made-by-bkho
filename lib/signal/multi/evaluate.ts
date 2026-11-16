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
import { MODULES, MULTI_CONFIG, STRATEGY_NAMES } from "./config";
import { buildPair, lastClosedIndex } from "./context";
import { decide } from "./decide";
import { fvgModule } from "./fvg";
import { liquiditySweepModule } from "./liquidity-sweep";
import { meanReversionModule } from "./mean-reversion";
import { readingAt, regimeSeries } from "./regime";
import { label, routedIn } from "./router";
import type { ChartInput, StrategyModule } from "./setup";
import { strictTrendModule } from "./strict-trend";
import type { Bars, Candidate, ModuleStatus, MultiState, RegimeReading, StrategyId, StrategySetup, Zone } from "./types";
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
}

export function evaluateMulti({ bars, now, spread, flags = DEFAULT_FLAGS }: EvaluateInput): MultiState {
  const nowSec = Math.floor(now.getTime() / 1000);
  const charts = prepareCharts(bars, nowSec);
  const regimes: RegimeReading[] = CHART_TIMEFRAMES.map((tf) => {
    const c = charts[tf];
    return c ? readingAt(tf, c.regime, c.closed - 1) : readingAt(tf, { regime: [], raw: [], dir: [], held: [], adx: [], slope: [], atrRatio: [], bwPct: [], structure: [] }, -1);
  });
  const current = new Map(regimes.map((r) => [r.tf, r]));

  const zones: Zone[] = [];
  const currentSetups: StrategySetup[] = [];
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
      const { candidates, zones: z } = scanModule(strategy, tf, charts, spread, chart.closed - MULTI_CONFIG.lookbackBars);
      zones.push(...z);
      for (const c of candidates) {
        // Current: still running and recent enough to act on.
        if (c.outcome === null && c.index >= chart.closed - MULTI_CONFIG.freshBars) currentSetups.push(c.setup);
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

  const decision = decide(currentSetups, spread);
  return {
    status: "ok",
    generatedAt: now.toISOString(),
    primary: current.get(MULTI_CONFIG.primaryTf) ?? null,
    regimes,
    modules,
    zones,
    decision,
    live: flags.live,
  };
}

/** The view when there's no real-time MT5 data: no signals at all, WAIT. */
export function unavailableMulti(now: Date, note: string, flags: ModuleFlags = DEFAULT_FLAGS): MultiState {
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
    decision: { verdict: "WAIT", selected: null, supporting: [], signals: [], rejected: [], conflicts: null, reasons: [note] },
    live: flags.live,
  };
}
