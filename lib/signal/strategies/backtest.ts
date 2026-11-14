/**
 * Research backtest: each strategy measured on its own, bar by bar, on every trading chart
 * (1m, 5m, 15m, 30m, 1H, 4H, 1D, each against its live direction chart; 1W is direction only).
 * Deterministic and pure: candles in, report out. Not wired into the verdict or the alerts.
 *
 *   1. Scan: each strategy runs separately on each chart, with the live gates and pricing
 *      (./gates.ts). Charts or direction charts without candles are skipped and listed.
 *   2. Single-count, per strategy: a signal is dropped (and listed with the one it repeats) when
 *        - its id was already counted,
 *        - it reuses a swing pivot, FVG zone, broken structure swing, order block or day's Asian
 *          range or London box (one per chart and UTC date, either side) already counted
 *          ("same swing level"),
 *        - its swing level has the same price, to the cent, as one counted on that chart and side
 *          within the swing lookback ("same level price"),
 *        - or it comes within `cooldownBars` of that strategy's previous counted signal on the same
 *          chart and side ("cooldown").
 *   3. Score each strategy alone: setups, wins (target touched first), losses (stop first; a bar
 *      touching both is a loss), still-open setups apart. Win = +R:R, loss = −1 R. Per chart too.
 *   4. Overlap across strategies: counted signals on the same chart and side within ±`overlapBars`
 *      of the first one are linked as one composite event. Each strategy's own stats still count its
 *      signal (and say how many overlapped); the combined line counts every event once, scored on
 *      its earliest signal, so two strategies on the same move aren't counted twice.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import { DIRECTION_TIMEFRAME, SETUP_RULES } from "../setups/engine";
import type { SetupSide } from "../setups/types";
import { scanAsianRangeBreakout } from "./asian-range-breakout";
import { scanBosChoch } from "./bos-choch";
import { scanFvg } from "./fvg";
import { scanLondonBreakout } from "./london-breakout";
import { scanOrderBlock } from "./order-block";
import { SWEEP_RULES, scanLiquiditySweep } from "./liquidity-sweep";
import { scanStrictTrend } from "./strict-trend";
import { STRATEGY_IDS, type ScanInput, type StrategyId, type StrategySignal } from "./types";

/** Charts that trade. 1W only confirms 1D's direction. */
export const BACKTEST_TIMEFRAMES: readonly ChartTimeframe[] = ["1m", "5m", "15m", "30m", "1H", "4H", "1D"];

export interface StrategyStats {
  totalSetups: number;
  wins: number;
  losses: number;
  /** Neither stop nor target touched by the end of the data: not in the win rate or R. */
  open: number;
  /** wins / (wins + losses); null without a finished setup. */
  winRate: number | null;
  /** Sum of R over finished setups (win +R:R, loss −1). */
  netR: number;
  /** Gross R won / gross R lost; null without a loss. */
  profitFactor: number | null;
  /** Signals linked with another strategy's signal in a composite event. */
  overlapping: number;
}

export interface DroppedSignal {
  signal: StrategySignal;
  reason: "same id" | "same swing level" | "same level price" | "cooldown";
  /** The counted signal it repeats. */
  duplicateOf: string;
}

export interface CompositeEvent {
  id: string;
  tf: ChartTimeframe;
  side: SetupSide;
  /** The earliest member (then the first in STRATEGY_IDS order): the event is scored on it. */
  lead: StrategySignal;
  members: StrategySignal[];
}

export interface BacktestReport {
  spread: number;
  charts: { tf: ChartTimeframe; directionTf: ChartTimeframe; bars: number; directionBars: number }[];
  skipped: { tf: ChartTimeframe; reason: string }[];
  /** Only the strategies asked for. */
  strategies: Partial<Record<StrategyId, { stats: StrategyStats; byTimeframe: Partial<Record<ChartTimeframe, StrategyStats>>; dropped: DroppedSignal[] }>>;
  /** Every strategy together, each composite event once. */
  combined: { events: number; multiStrategy: number; stats: StrategyStats };
  composites: CompositeEvent[];
}

export interface BacktestOptions {
  /** Candles per timeframe, oldest first (any span; the direction charts must cover it). */
  bars: Partial<Record<ChartTimeframe, Candle[]>>;
  /** Dollars per trade, inside every entry and ratio (default: the live engine's 0.3). */
  spread?: number;
  /** Bars forming at this moment don't trigger (default: every bar closed but each chart's last). */
  nowSec?: number;
  strategies?: readonly StrategyId[];
  cooldownBars?: number;
  overlapBars?: number;
}

const order = (id: StrategyId) => STRATEGY_IDS.indexOf(id);
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/** Step 2: per-strategy single-counting. Pure; input order doesn't matter. */
export function singleCount(
  signals: readonly StrategySignal[],
  { cooldownBars = 3, levelMemoryBars = SWEEP_RULES.swingLookback }: { cooldownBars?: number; levelMemoryBars?: number } = {},
): { kept: StrategySignal[]; dropped: DroppedSignal[] } {
  const sorted = [...signals].sort(
    (a, b) => order(a.strategy) - order(b.strategy) || a.tf.localeCompare(b.tf) || a.side.localeCompare(b.side) || a.index - b.index,
  );
  const ids = new Map<string, StrategySignal>();
  const pivots = new Map<string, StrategySignal>();
  const prices = new Map<string, StrategySignal>();
  const last = new Map<string, StrategySignal>();
  const kept: StrategySignal[] = [];
  const dropped: DroppedSignal[] = [];
  for (const s of sorted) {
    const lane = `${s.strategy}|${s.tf}|${s.side}`;
    const pivotKey = s.level && `${s.strategy}|${s.level.key}`;
    const priceKey = s.level && `${lane}|${s.level.price.toFixed(2)}`;
    const samePrice = priceKey ? prices.get(priceKey) : undefined;
    const prev = last.get(lane);
    const repeat: [DroppedSignal["reason"], StrategySignal | undefined][] = [
      ["same id", ids.get(`${s.strategy}|${s.id}`)],
      ["same swing level", pivotKey ? pivots.get(pivotKey) : undefined],
      ["same level price", samePrice && s.index - samePrice.index <= levelMemoryBars ? samePrice : undefined],
      ["cooldown", prev && s.index - prev.index <= cooldownBars ? prev : undefined],
    ];
    const hit = repeat.find(([, of]) => of);
    if (hit) {
      dropped.push({ signal: s, reason: hit[0], duplicateOf: hit[1]!.id });
      continue;
    }
    kept.push(s);
    ids.set(`${s.strategy}|${s.id}`, s);
    if (pivotKey) pivots.set(pivotKey, s);
    if (priceKey) prices.set(priceKey, s);
    last.set(lane, s);
  }
  return { kept, dropped };
}

/** Step 4: link signals of different strategies on the same chart and side within ±overlapBars. */
export function linkOverlaps(signals: readonly StrategySignal[], overlapBars = 1): CompositeEvent[] {
  const lanes = new Map<string, StrategySignal[]>();
  for (const s of signals) {
    const k = `${s.tf}|${s.side}`;
    const lane = lanes.get(k);
    if (lane) lane.push(s);
    else lanes.set(k, [s]);
  }
  const events: CompositeEvent[] = [];
  for (const lane of lanes.values()) {
    lane.sort((a, b) => a.index - b.index || order(a.strategy) - order(b.strategy));
    let current: CompositeEvent | null = null;
    for (const s of lane) {
      if (current && s.index - current.lead.index <= overlapBars && !current.members.some((m) => m.strategy === s.strategy)) {
        current.members.push(s);
        current.id = `${current.lead.tf}:composite:${current.lead.side}:${current.members.map((m) => m.strategy).join("+")}:${current.lead.triggeredAt}`;
        continue;
      }
      current = { id: s.id, tf: s.tf, side: s.side, lead: s, members: [s] };
      events.push(current);
    }
  }
  return events.sort((a, b) => Date.parse(a.lead.triggeredAt) - Date.parse(b.lead.triggeredAt) || order(a.lead.strategy) - order(b.lead.strategy));
}

/** Step 3: one strategy's (or the composites') numbers. */
export function scoreSignals(signals: readonly StrategySignal[], overlapping: ReadonlySet<StrategySignal> = new Set()): StrategyStats {
  let wins = 0;
  let losses = 0;
  let won = 0;
  let lost = 0;
  for (const s of signals) {
    if (s.outcome === "target") {
      wins++;
      won += s.levels.rewardToRisk;
    } else if (s.outcome === "stop") {
      losses++;
      lost += 1;
    }
  }
  const done = wins + losses;
  return {
    totalSetups: signals.length,
    wins,
    losses,
    open: signals.length - done,
    winRate: done ? round(wins / done, 4) : null,
    netR: round(won - lost, 2),
    profitFactor: lost ? round(won / lost, 2) : null,
    overlapping: signals.filter((s) => overlapping.has(s)).length,
  };
}

export function runBacktest({ bars, spread = SETUP_RULES.spread, nowSec, strategies = STRATEGY_IDS, cooldownBars = 3, overlapBars = 1 }: BacktestOptions): BacktestReport {
  const now =
    nowSec ??
    Math.max(...Object.entries(bars).map(([tf, b]) => (b?.length ? b[b.length - 1].time + TIMEFRAME_SECONDS[tf as ChartTimeframe] : -Infinity)));
  const wanted = new Set(strategies);
  const charts: BacktestReport["charts"] = [];
  const skipped: BacktestReport["skipped"] = [];
  const raw: StrategySignal[] = [];

  for (const tf of BACKTEST_TIMEFRAMES) {
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    const b = bars[tf];
    const d = bars[dirTf];
    if (!b?.length || !d?.length) {
      skipped.push({ tf, reason: !b?.length ? `no ${tf} candles` : `no ${dirTf} direction candles` });
      continue;
    }
    charts.push({ tf, directionTf: dirTf, bars: b.length, directionBars: d.length });
    const input: ScanInput = { tf, bars: b, dirTf, dirBars: d, nowSec: now, spread, hourly: bars["1H"] };
    // Each scanner on its own; signals are only grouped by strategy afterwards.
    if (STRATEGY_IDS.some((id) => id.startsWith("strict:") && wanted.has(id))) raw.push(...scanStrictTrend(input));
    if (wanted.has("liquidity-sweep")) raw.push(...scanLiquiditySweep(input));
    if (wanted.has("fvg")) raw.push(...scanFvg(input));
    if (wanted.has("bos-choch")) raw.push(...scanBosChoch(input));
    if (wanted.has("order-block")) raw.push(...scanOrderBlock(input));
    if (wanted.has("asian-range-breakout")) raw.push(...scanAsianRangeBreakout(input));
    if (wanted.has("london-breakout")) raw.push(...scanLondonBreakout(input));
  }

  const { kept, dropped } = singleCount(
    raw.filter((s) => wanted.has(s.strategy)),
    { cooldownBars },
  );
  const composites = linkOverlaps(kept, overlapBars);
  const linked = new Set(composites.filter((e) => e.members.length > 1).flatMap((e) => e.members));

  const report: BacktestReport["strategies"] = {};
  for (const id of STRATEGY_IDS) {
    if (!wanted.has(id)) continue;
    const mine = kept.filter((s) => s.strategy === id);
    const byTimeframe: Partial<Record<ChartTimeframe, StrategyStats>> = {};
    for (const { tf } of charts) byTimeframe[tf] = scoreSignals(mine.filter((s) => s.tf === tf), linked);
    report[id] = { stats: scoreSignals(mine, linked), byTimeframe, dropped: dropped.filter((x) => x.signal.strategy === id) };
  }

  return {
    spread,
    charts,
    skipped,
    strategies: report,
    combined: {
      events: composites.length,
      multiStrategy: composites.filter((e) => e.members.length > 1).length,
      stats: scoreSignals(composites.map((e) => e.lead)),
    },
    composites,
  };
}
