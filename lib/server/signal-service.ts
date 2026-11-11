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
import { evaluateSetups, timeframesFor } from "../signal/setups/engine";
import { evaluateRangeSetups } from "../signal/setups/range-engine";
import { activeSetups } from "../signal/setups/active";
import { DEFAULT_STRATEGY, isStrategy, type Strategy } from "../signal/strategy";
import type { SetupState } from "../signal/setups/types";
import { basisFrom, type ServerBasis, type SpotTrade } from "./spot-basis";
import { DEFAULT_MODE, isTradingMode, type TradingMode } from "../signal/modes";
import {
  getGoldChart,
  getGoldDaily,
  getGoldHourly,
  getGoldHourlyLong,
  getGoldIntraday,
  getMacroSnapshot,
  getMacroTrend,
  type MacroSnapshot,
} from "./market-data";

/** A futures-to-spot gap larger than this is treated as bad input and ignored. */
const MAX_SHIFT_FRACTION = 0.03;

/**
 * `shift` (spot − futures) and `spot` come from the client's live feed.
 * Both are bounded here and in the engine, so a bad value can't move the
 * levels far.
 */
/** A mode's own candles are a bonus: if one fails, the engine steps up a timeframe instead of failing. */
const optional = <T>(p: Promise<T>): Promise<T | undefined> => p.catch((err) => {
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
function modeData(mode: TradingMode): Promise<ModeExtras> {
  switch (mode) {
    case "scalp":
      return Promise.all([optional(getGoldIntraday("M5")), optional(getGoldIntraday("M15"))]).then(([m5, m15]) => ({ m5, m15 }));
    case "day":
      return optional(getGoldIntraday("M30")).then((m30) => ({ m30 }));
    case "swing":
      return Promise.all([optional(getGoldHourlyLong()), optional(getMacroTrend())]).then(([hourlyLong, trend]) => ({ hourlyLong, trend }));
  }
}

/**
 * Candles for the setup engine: each trading chart of the mode and its direction chart.
 * 1H uses 60 days (the 200-bar averages need the history); a timeframe that fails is
 * left out and reported as unavailable, it doesn't fail the signal.
 */
async function setupBars(mode: TradingMode): Promise<Partial<Record<ChartTimeframe, Candle[]>>> {
  const tfs = timeframesFor(mode);
  const loaded = await Promise.all(
    tfs.map((tf) => optional(tf === "1H" ? getGoldHourlyLong() : getGoldChart(tf).then((g) => g.candles))),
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
  // Strict Trend (engine.ts) unless the caller picked Active / Range (range-engine.ts).
  const rawStrategy = read("strategy");
  const strategy: Strategy = isStrategy(rawStrategy) ? rawStrategy : DEFAULT_STRATEGY;
  const [gold, daily, macro, { trend, ...candles }, bars] = await Promise.all([
    getGoldHourly(),
    getGoldDaily(),
    getMacroSnapshot(),
    modeData(mode),
    setupBars(mode),
  ]);

  const rawShift = Number(read("shift"));
  const shift = Number.isFinite(rawShift) && Math.abs(rawShift) <= gold.lastPrice * MAX_SHIFT_FRACTION ? rawShift : 0;
  const rawSpot = read("spot");
  // The engine ignores a spot more than 2% from the shifted close.
  const spot = rawSpot === null || rawSpot === undefined || rawSpot === "" ? undefined : Number(rawSpot);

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
  const setups = strategy === "range" ? evaluateRangeSetups({ mode, bars, now, shift }) : evaluateSetups({ mode, bars, now, shift });
  // Every running setup, not just the one the verdict shows (a new one doesn't wait for the old one to finish).
  return { ...signal, setups: { ...setups, active: activeSetups({ mode, bars, now, shift }, strategy) } };
}

/**
 * The background alert job's view: every mode's setup state, with levels on
 * spot. `trades` are recent spot prices (from the price relay); the futures-to-
 * spot gap is measured from them like the dashboard does. No usable spot means
 * no states: levels in futures terms would be off by the basis.
 */
export async function computeBackgroundSetups(
  trades: SpotTrade[],
  now = new Date(),
): Promise<{ basis: ServerBasis | null; states: Partial<Record<TradingMode, SetupState>> }> {
  const gold = await getGoldHourly();
  const basis = basisFrom(trades, { lastPrice: gold.lastPrice, asOfMs: Date.parse(gold.asOf) });
  if (!basis) return { basis: null, states: {} };
  const modes: TradingMode[] = ["scalp", "day", "swing"];
  const all = await Promise.all(modes.map((mode) => setupBars(mode)));
  const states: Partial<Record<TradingMode, SetupState>> = {};
  modes.forEach((mode, i) => {
    const input = { mode, bars: all[i], now, shift: basis.delta };
    states[mode] = { ...evaluateSetups(input), active: activeSetups(input) };
  });
  return { basis, states };
}
