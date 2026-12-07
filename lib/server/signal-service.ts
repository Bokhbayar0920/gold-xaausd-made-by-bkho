/**
 * Computes the signal for a request. Shared by /api/signal (what the user
 * sees) and the background alert job (/api/cron/setup-alerts), so both agree.
 */
import "server-only";
import type { FullSignal } from "../market-api";
import type { Candle } from "../types";
import type { ChartTimeframe } from "../candles";
import { generateSignal } from "../signal/engine";
import { SETUP_RULES, evaluateSetups, timeframesFor } from "../signal/setups/engine";
import { evaluateRangeSetups } from "../signal/setups/range-engine";
import { activeSetups } from "../signal/setups/active";
import { DEFAULT_STRATEGY, isStrategy, type Strategy } from "../signal/strategy";
import type { ActiveSetup, PendingSetup, SetupGate, SetupState } from "../signal/setups/types";
import { TIMEFRAME_SECONDS } from "../candles";
import { DEFAULT_MODE, TRADING_MODES, isTradingMode, type TradingMode } from "../signal/modes";
import {
  getGoldChart,
  getGoldDaily,
  getGoldHourly,
  getGoldHourlyLong,
  getMacroSnapshot,
  withMarketSource,
  type MarketSource,
} from "./market-data";
import { BridgeError, getTick, liveSpread } from "./mt5";
import { CHART_TIMEFRAMES } from "../candles";
import { mt5Source, yahooSource, type DataSourceInfo } from "../data-source";
import { evaluateLiveSetups } from "../signal/live/engine";
import { scanSetups, type ScanResult } from "../signal/live/scanner";
import { SetupLock } from "../signal/live/lock";
import { BIAS_TIMEFRAME } from "../signal/live/rules";
import type { LiveSetupState } from "../signal/live/types";

/**
 * Locks of the live engine's setups (lib/signal/live/lock.ts), per server instance. The engine is
 * deterministic on closed bars, so another instance computes the same levels; the lock only guards
 * against drift from a shifted candle window or spread.
 */
const liveLock = new SetupLock();

/** Candles of all eight charts for the live engine (1H: the 60-day history). A chart that fails is left out. */
async function liveBars(source: MarketSource): Promise<Partial<Record<ChartTimeframe, Candle[]>>> {
  const loaded = await Promise.all(
    CHART_TIMEFRAMES.map((tf) => optional(tf === "1H" ? getGoldHourlyLong(source) : getGoldChart(tf, source).then((g) => g.candles))),
  );
  return Object.fromEntries(CHART_TIMEFRAMES.map((tf, i) => [tf, loaded[i]]).filter(([, bars]) => bars));
}

/** On the delayed backup no live setup is produced: every chart waits, saying why. */
function backupLive(spread: number): LiveSetupState {
  return {
    spread,
    setups: [...CHART_TIMEFRAMES].reverse().map((tf) => ({
      id: null,
      tf,
      direction: "WAIT" as const,
      setupType: null,
      confidence: 0,
      entry: null,
      stopLoss: null,
      takeProfit: null,
      rewardToRisk: null,
      invalidationLevel: null,
      keyLevels: [],
      mtfAlignment: { htf: BIAS_TIMEFRAME[tf], htfTrend: "none" as const, htfAdx: null, htfStructure: "none" as const, ltfTrend: "none" as const, aligned: false },
      triggeredAt: null,
      reasoning: ["live broker data unavailable: the delayed futures backup never produces setups"],
    })),
  };
}

/** A futures-to-spot gap larger than this is treated as bad input and ignored. */
const MAX_SHIFT_FRACTION = 0.03;

/**
 * `shift` (spot − futures) and `spot` come from the client's live feed.
 * Both are bounded here and in the engine, so a bad value can't move the
 * levels far.
 */
/**
 * A mode's own candles are a bonus: if one fails, the engine steps up a timeframe instead of
 * failing. Except on MT5: a bridge failure is rethrown, so the whole computation reruns on the
 * backup data instead of mixing broker and futures prices.
 */
const optional = <T>(p: Promise<T>): Promise<T | undefined> =>
  p.catch((err) => {
    if (err instanceof BridgeError) throw err;
    console.warn("[signal] optional market data failed:", err instanceof Error ? err.message : err);
    return undefined;
  });

/**
 * Candles for the setup engine: each trading chart of the mode and its direction chart.
 * 1H uses 60 days (the 200-bar averages need the history); a timeframe that fails is
 * left out and reported as unavailable, it doesn't fail the signal.
 */
async function setupBars(mode: TradingMode, source: MarketSource): Promise<Partial<Record<ChartTimeframe, Candle[]>>> {
  const tfs = timeframesFor(mode);
  const loaded = await Promise.all(
    tfs.map((tf) => optional(tf === "1H" ? getGoldHourlyLong(source) : getGoldChart(tf, source).then((g) => g.candles))),
  );
  return Object.fromEntries(tfs.map((tf, i) => [tf, loaded[i]]).filter(([, bars]) => bars));
}

export async function computeSignal(
  params: URLSearchParams | { shift?: unknown; spot?: unknown; mode?: unknown; strategy?: unknown },
): Promise<FullSignal> {
  const read = (k: "shift" | "spot" | "mode" | "strategy") => (params instanceof URLSearchParams ? params.get(k) : params[k]);
  const rawMode = read("mode");
  const mode: TradingMode = isTradingMode(rawMode) ? rawMode : DEFAULT_MODE;
  // Which engine's setups: the caller's explicit choice (trend or range), else Strict Trend.
  const rawStrategy = read("strategy");
  const strategy: Strategy = isStrategy(rawStrategy) ? rawStrategy : DEFAULT_STRATEGY;
  // The other modes' charts load alongside, for the every-mode setup lists.
  const others = TRADING_MODES.filter((m) => m !== mode);

  const { value, source, fallbackReason } = await withMarketSource(async (source) => {
    const [gold, daily, macro, bars, otherBars, tick, allBars] = await Promise.all([
      getGoldHourly(source),
      getGoldDaily(source),
      getMacroSnapshot(),
      setupBars(mode, source),
      Promise.all(others.map((m) => setupBars(m, source))),
      source === "mt5" ? getTick() : Promise.resolve(null),
      source === "mt5" ? liveBars(source) : Promise.resolve({}),
    ]);

    // MT5 candles are already the broker's prices: no futures-to-spot shift, the bid is the
    // current price, and setups are priced with the live spread. On Yahoo's futures, the client's
    // measured shift and spot apply, and the assumed spread.
    let shift = 0;
    let spot: number | undefined = tick?.bid;
    if (source === "yahoo") {
      const rawShift = Number(read("shift"));
      shift = Number.isFinite(rawShift) && Math.abs(rawShift) <= gold.lastPrice * MAX_SHIFT_FRACTION ? rawShift : 0;
      const rawSpot = read("spot");
      // The engine ignores a spot more than 2% from the shifted close.
      spot = rawSpot === null || rawSpot === undefined || rawSpot === "" ? undefined : Number(rawSpot);
    }
    const spread = source === "mt5" ? liveSpread(tick, SETUP_RULES.spread) : SETUP_RULES.spread;

    const signal = generateSignal({
      mode,
      hourly: gold.candles,
      daily,
      macro,
      now: new Date(),
      shift,
      spot,
      candlesAsOf: gold.asOf,
    });
    const now = new Date();
    const input = { mode, bars, now, shift, spread };
    // Live broker data only: on the Yahoo backup (delayed futures) no setup is generated or shown;
    // the dashboard shows the bridge-offline banner instead.
    if (source !== "mt5") {
      const none: SetupState = { strategy, status: "wait", setup: null, active: [], pending: [], closed: [], gates: [], spread, allModes: { active: [], pending: [], gates: [] } };
      return { ...signal, setups: none, live: backupLive(spread), dataSource: yahooSource({ asOf: gold.asOf }) };
    }
    const live = liveLock.apply(evaluateLiveSetups({ bars: allBars, now, spread }));
    const setups = strategy === "range" ? evaluateRangeSetups(input) : evaluateSetups(input);
    // Every mode's setups, for Active trades and Pending setups (filtered by style there).
    const allModes = everyModeSetups([[mode, bars], ...others.map((m, i) => [m, otherBars[i]] as const)], { now, shift, spread, strategy });
    return {
      ...signal,
      priceBasis: source === "mt5" ? { kind: "spot" as const, shift: 0 } : signal.priceBasis,
      // Every running setup, not just the one the verdict shows (a new one doesn't wait for the old one to finish).
      setups: { ...setups, active: activeSetups(input, strategy), allModes },
      live,
      dataSource: mt5Source({ symbol: tick?.symbol ?? gold.ticker, spread: tick?.spread ?? null, tickTime: tick?.time ?? null }),
    };
  });
  return { ...value, ...(fallbackReason ? { dataNote: fallbackReason } : {}) };
}

/**
 * Every mode's running and pending setups and chart gates, each once (15m is in both scalp and
 * day mode): the highest timeframe first, then the most recent (pending: the soonest to close).
 */
function everyModeSetups(
  modes: readonly (readonly [TradingMode, Awaited<ReturnType<typeof setupBars>>])[],
  { now, shift, spread, strategy }: { now: Date; shift: number; spread: number; strategy: Strategy },
): NonNullable<SetupState["allModes"]> {
  const active = new Map<string, ActiveSetup>();
  const pending = new Map<string, PendingSetup>();
  const gates = new Map<string, SetupGate>();
  for (const [mode, bars] of modes) {
    const input = { mode, bars, now, shift, spread };
    const state = strategy === "range" ? evaluateRangeSetups(input) : evaluateSetups(input);
    for (const s of activeSetups(input, strategy)) if (!active.has(s.id)) active.set(s.id, s);
    for (const p of state.pending) if (!pending.has(p.id)) pending.set(p.id, p);
    for (const g of state.gates) if (!gates.has(g.tf) || (!gates.get(g.tf)!.data && g.data)) gates.set(g.tf, g);
  }
  const rank = (tf: ChartTimeframe) => TIMEFRAME_SECONDS[tf];
  return {
    active: [...active.values()]
      .sort((a, b) => rank(b.tf) - rank(a.tf) || Date.parse(b.triggeredAt) - Date.parse(a.triggeredAt))
      .slice(0, 15),
    pending: [...pending.values()].sort((a, b) => rank(b.tf) - rank(a.tf) || Date.parse(a.closesAt) - Date.parse(b.closesAt)).slice(0, 12),
    gates: [...gates.values()],
  };
}

/**
 * The background alert job's view: every mode's setups from both engines, Strict Trend (`states`)
 * and Active / Range (`range`), on the broker's real-time MT5 data, priced with the live spread.
 * Only on MT5: on the backup (Yahoo's futures, about 10 minutes late) setup alerts pause, so both
 * are empty and `reason` says why.
 */
export async function computeBackgroundSetups(now = new Date()): Promise<{
  source: MarketSource;
  reason?: string;
  spread: number;
  /** The live bid. */
  spot: number | null;
  /** Strict Trend, per mode. */
  states: Partial<Record<TradingMode, SetupState>>;
  /** Active / Range, per mode. */
  range: Partial<Record<TradingMode, SetupState>>;
}> {
  const { value, source, fallbackReason } = await withMarketSource(async (source) => {
    if (source !== "mt5") return null; // no Yahoo load: nothing is sent from the backup
    const tick = await getTick();
    const spread = liveSpread(tick, SETUP_RULES.spread);
    const all = await Promise.all(TRADING_MODES.map((mode) => setupBars(mode, "mt5")));
    const states: Partial<Record<TradingMode, SetupState>> = {};
    const range: Partial<Record<TradingMode, SetupState>> = {};
    TRADING_MODES.forEach((mode, i) => {
      const input = { mode, bars: all[i], now, shift: 0, spread };
      states[mode] = { ...evaluateSetups(input), active: activeSetups(input, "trend") };
      range[mode] = { ...evaluateRangeSetups(input), active: activeSetups(input, "range") };
    });
    return { spread, spot: tick.bid, states, range };
  });
  if (!value) {
    return { source, reason: fallbackReason, spread: SETUP_RULES.spread, spot: null, states: {}, range: {} };
  }
  return { source, ...value };
}

/**
 * The live engine's locked setups on the broker's real-time MT5 data, for alerts (cron and the owner's
 * dashboard). Same lock store as /api/signal, so the levels alerted are the levels shown. On the delayed
 * futures backup nothing is produced: alerts pause.
 */
export async function computeLiveSetups(now = new Date()): Promise<{
  source: MarketSource;
  reason?: string;
  spread: number;
  spot: number | null;
  live: LiveSetupState | null;
}> {
  const { value, source, fallbackReason } = await withMarketSource(async (source) => {
    if (source !== "mt5") return null;
    const [tick, bars] = await Promise.all([getTick(), liveBars("mt5")]);
    const spread = liveSpread(tick, SETUP_RULES.spread);
    return { spread, spot: tick.bid, live: liveLock.apply(evaluateLiveSetups({ bars, now, spread })) };
  });
  if (!value) return { source, reason: fallbackReason, spread: SETUP_RULES.spread, spot: null, live: null };
  return { source, ...value };
}

/**
 * The on-demand scan (/api/signal/scan): all eight charts from the broker's MT5 data, through the same
 * lock store as /api/signal and the alerts, so ENTER_NOW shows exactly the levels on the dashboard.
 * On the delayed futures backup nothing is scanned: NO_TRADE (data).
 */
export async function computeScan(now = new Date()): Promise<{ scan: ScanResult; source: MarketSource; reason?: string; dataSource: DataSourceInfo }> {
  const { value, source, fallbackReason } = await withMarketSource(async (source) => {
    if (source !== "mt5") return null;
    const [tick, bars] = await Promise.all([getTick(), liveBars("mt5")]);
    const spread = liveSpread(tick, SETUP_RULES.spread);
    const state = liveLock.apply(evaluateLiveSetups({ bars, now, spread }));
    return { tick, scan: scanSetups({ bars, now, spread, state, spot: tick.bid }) };
  });
  if (!value) {
    const spread = SETUP_RULES.spread;
    const scan = scanSetups({ bars: {}, now, spread, state: backupLive(spread) });
    return {
      source,
      reason: fallbackReason,
      dataSource: yahooSource(),
      scan: { ...scan, noTradeReason: "Live MT5 broker data unavailable: the delayed futures backup is never scanned for trades." },
    };
  }
  return { source, scan: value.scan, dataSource: mt5Source({ symbol: value.tick.symbol, spread: value.tick.spread ?? null, tickTime: value.tick.time ?? null }) };
}
