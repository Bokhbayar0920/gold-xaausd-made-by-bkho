/**
 * Computes the signal for a request. Shared by /api/signal (what the user
 * sees) and /api/trade (what gets traded), so both always agree.
 */
import "server-only";
import type { FullSignal } from "../market-api";
import type { Candle } from "../types";
import { parseSizing } from "../signal/agents/risk";
import { generateSignal } from "../signal/engine";
import { DEFAULT_MODE, isTradingMode, type TradingMode } from "../signal/modes";
import {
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

export async function computeSignal(
  params: URLSearchParams | { shift?: unknown; spot?: unknown; mode?: unknown },
  /** Balance and risk % (raw header strings are fine): adds a lot size when both are valid. */
  sizing?: { balance: unknown; riskPercent: unknown },
): Promise<FullSignal> {
  const read = (k: "shift" | "spot" | "mode") => (params instanceof URLSearchParams ? params.get(k) : params[k]);
  const rawMode = read("mode");
  const mode: TradingMode = isTradingMode(rawMode) ? rawMode : DEFAULT_MODE;
  const [gold, daily, macro, { trend, ...candles }] = await Promise.all([
    getGoldHourly(),
    getGoldDaily(),
    getMacroSnapshot(),
    modeData(mode),
  ]);

  const rawShift = Number(read("shift"));
  const shift = Number.isFinite(rawShift) && Math.abs(rawShift) <= gold.lastPrice * MAX_SHIFT_FRACTION ? rawShift : 0;
  const rawSpot = read("spot");
  // The engine ignores a spot more than 2% from the shifted close.
  const spot = rawSpot === null || rawSpot === undefined || rawSpot === "" ? undefined : Number(rawSpot);

  return generateSignal({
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
}
