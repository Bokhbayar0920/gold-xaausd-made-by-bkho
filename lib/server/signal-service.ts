/**
 * Computes the signal for a request. Shared by /api/signal (what the user
 * sees) and the background alert job (/api/cron/setup-alerts), so both agree.
 */
import "server-only";
import type { FullSignal } from "../market-api";
import type { Candle } from "../types";
import type { ChartTimeframe } from "../candles";
import { parseSizing } from "../signal/agents/risk";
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
  getGoldIntraday,
  getMacroSnapshot,
  getMacroTrend,
  withMarketSource,
  type MacroSnapshot,
  type MarketSource,
} from "./market-data";
import { BridgeError, getTick, liveSpread } from "./mt5";
import { evaluateMulti, unavailableMulti } from "../signal/multi/evaluate";
import { multiSetupState } from "../signal/multi/headline";
import { marketActivity } from "../signal/activity/detect";
import type { MarketActivity } from "../signal/activity/types";
import { guardWatchlist } from "../signal/activity/watchlist-guard";
import type { Bars, MultiState } from "../signal/multi/types";
import { strategyFlags } from "./strategy-flags";

/**
 * The multi-strategy view (lib/signal/multi) for these candles. Every visitor's refresh asks for it,
 * so the answer is kept for a few seconds per server instance, keyed on the candles it was computed
 * from (last bar of every chart), the spread and the module switches.
 */
const MULTI_TTL_MS = 5_000;
let multiCache: { key: string; at: number; value: MultiState } | null = null;

export function multiFor(bars: Bars, now: Date, spread: number): MultiState {
  const flags = strategyFlags();
  const key = JSON.stringify([
    Object.entries(bars).map(([tf, b]) => [tf, b?.length ?? 0, b?.at(-1)?.time ?? 0, b?.at(-1)?.close ?? 0]),
    Math.floor(now.getTime() / 60_000),
    spread,
    flags,
  ]);
  if (multiCache && multiCache.key === key && now.getTime() - multiCache.at < MULTI_TTL_MS) return multiCache.value;
  const value = evaluateMulti({ bars, now, spread, flags, engine: flags.engine });
  multiCache = { key, at: now.getTime(), value };
  return value;
}

/** Every chart the modes loaded, in one record (each timeframe once). */
const mergeBars = (...parts: Partial<Record<ChartTimeframe, Candle[]>>[]): Bars => Object.assign({}, ...parts);

/** The multi state with stale PRE-SIGNALS marked invalidated (lib/signal/activity/watchlist-guard.ts). */
function guardedMulti(m: MultiState, bars: Bars, now: Date, livePrice?: number | null): MultiState {
  return { ...m, watchlist: guardWatchlist(m.watchlist, bars["5m"], Math.floor(now.getTime() / 1000), livePrice) };
}

function unavailableActivity(now: Date): MarketActivity {
  return { status: "unavailable", generatedAt: now.toISOString(), events: [], twoWay: [], stats: [], method: "" };
}

const NO_MT5 = "No real-time MT5 data: the multi-strategy engine doesn't signal on the delayed backup data.";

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

interface ModeExtras {
  m5?: Candle[];
  m15?: Candle[];
  m30?: Candle[];
  hourlyLong?: Candle[];
  trend?: MacroSnapshot["trend"];
}

/** Extra data each mode needs, on top of H1, D1 and today's macro (always loaded for the verdict). */
function modeData(mode: TradingMode, source: MarketSource): Promise<ModeExtras> {
  switch (mode) {
    case "scalp":
      return Promise.all([optional(getGoldIntraday("M5", source)), optional(getGoldIntraday("M15", source))]).then(([m5, m15]) => ({ m5, m15 }));
    case "day":
      return optional(getGoldIntraday("M30", source)).then((m30) => ({ m30 }));
    case "swing":
      return Promise.all([optional(getGoldHourlyLong(source)), optional(getMacroTrend())]).then(([hourlyLong, trend]) => ({ hourlyLong, trend }));
  }
}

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
  /** Balance and risk % (raw header strings are fine): adds a lot size when both are valid. */
  sizing?: { balance: unknown; riskPercent: unknown },
): Promise<FullSignal> {
  const read = (k: "shift" | "spot" | "mode" | "strategy") => (params instanceof URLSearchParams ? params.get(k) : params[k]);
  const rawMode = read("mode");
  const mode: TradingMode = isTradingMode(rawMode) ? rawMode : DEFAULT_MODE;
  // Which engine's setups make the headline: the caller's explicit choice (multi, trend, range), else
  // the server's PRIMARY engine (DECISION_ENGINE: legacy = Strict Trend, multi = the multi-regime engine).
  const flags = strategyFlags();
  const rawStrategy = read("strategy");
  const view: Strategy = isStrategy(rawStrategy) ? rawStrategy : flags.engine === "multi" ? "multi" : DEFAULT_STRATEGY;
  // The legacy engines' own lists (Active trades in their views) use Strict Trend under the multi view.
  const strategy: "trend" | "range" = view === "range" ? "range" : "trend";
  // The other modes' charts load alongside, for the every-mode setup lists.
  const others = TRADING_MODES.filter((m) => m !== mode);

  const { value, source, fallbackReason } = await withMarketSource(async (source) => {
    const [gold, daily, macro, { trend, ...candles }, bars, otherBars, tick] = await Promise.all([
      getGoldHourly(source),
      getGoldDaily(source),
      getMacroSnapshot(),
      modeData(mode, source),
      setupBars(mode, source),
      Promise.all(others.map((m) => setupBars(m, source))),
      source === "mt5" ? getTick() : Promise.resolve(null),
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
      ...candles,
      macro: trend ? { ...macro, trend } : macro,
      now: new Date(),
      shift,
      spot,
      sizing: sizing ? parseSizing(sizing.balance, sizing.riskPercent) : null,
      candlesAsOf: gold.asOf,
    });
    const now = new Date();
    const input = { mode, bars, now, shift, spread };
    // Live broker data only: on the Yahoo backup (delayed futures) no setup is generated or shown;
    // the dashboard shows the bridge-offline banner instead.
    if (source !== "mt5") {
      const none: SetupState = { strategy: view, status: "wait", setup: null, active: [], pending: [], closed: [], gates: [], spread, allModes: { active: [], pending: [], gates: [] } };
      return { ...signal, engine: flags.engine, setups: none, multi: unavailableMulti(now, NO_MT5, flags, flags.engine), activity: unavailableActivity(now) };
    }
    // The regime-aware multi-strategy view, over every chart the modes loaded (MT5 only).
    const merged = mergeBars(...otherBars, bars);
    const multi = guardedMulti(multiFor(merged, now, spread), merged, now, tick?.bid);
    // Supplementary, informational Market Activity (lib/signal/activity): never a signal, never alerted.
    const activity = marketActivity({ bars: merged, now, livePrice: tick?.bid });
    if (view === "multi") {
      return {
        ...signal,
        engine: flags.engine,
        priceBasis: { kind: "spot" as const, shift: 0 },
        setups: multiSetupState(multi, spread),
        multi,
        activity,
      };
    }
    const setups = strategy === "range" ? evaluateRangeSetups(input) : evaluateSetups(input);
    // Every mode's setups, for Active trades and Pending setups (filtered by style there).
    const allModes = everyModeSetups([[mode, bars], ...others.map((m, i) => [m, otherBars[i]] as const)], { now, shift, spread, strategy });
    return {
      ...signal,
      priceBasis: source === "mt5" ? { kind: "spot" as const, shift: 0 } : signal.priceBasis,
      // Every running setup, not just the one the verdict shows (a new one doesn't wait for the old one to finish).
      engine: flags.engine,
      setups: { ...setups, active: activeSetups(input, strategy), allModes },
      multi,
      activity,
    };
  });
  return { ...value, dataSource: source, ...(fallbackReason ? { dataNote: fallbackReason } : {}) };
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
  /** The multi-strategy view (its validated signals may be alerted per module, lib/server/strategy-flags.ts). */
  multi: MultiState;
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
    const merged = mergeBars(...all);
    return { spread, spot: tick.bid, states, range, multi: guardedMulti(multiFor(merged, now, spread), merged, now, tick.bid) };
  });
  if (!value) {
    const flags = strategyFlags();
    return { source, reason: fallbackReason, spread: SETUP_RULES.spread, spot: null, states: {}, range: {}, multi: unavailableMulti(now, NO_MT5, flags, flags.engine) };
  }
  return { source, ...value };
}
