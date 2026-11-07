/**
 * Computes the signal for a request. Shared by /api/signal (what the user
 * sees) and /api/trade (what gets traded), so both always agree.
 */
import "server-only";
import type { FullSignal } from "../market-api";
import { generateSignal } from "../signal/engine";
import { getGoldDaily, getGoldHourly, getMacroSnapshot } from "./market-data";

/** A futures-to-spot gap larger than this is treated as bad input and ignored. */
const MAX_SHIFT_FRACTION = 0.03;

/**
 * `shift` (spot − futures) and `spot` come from the client's live feed.
 * Both are bounded here and in the engine, so a bad value can't move the
 * levels far.
 */
export async function computeSignal(params: URLSearchParams | { shift?: unknown; spot?: unknown }): Promise<FullSignal> {
  const [gold, daily, macro] = await Promise.all([getGoldHourly(), getGoldDaily(), getMacroSnapshot()]);
  const read = (k: "shift" | "spot") => (params instanceof URLSearchParams ? params.get(k) : params[k]);

  const rawShift = Number(read("shift"));
  const shift = Number.isFinite(rawShift) && Math.abs(rawShift) <= gold.lastPrice * MAX_SHIFT_FRACTION ? rawShift : 0;
  const rawSpot = read("spot");
  // The engine ignores a spot more than 2% from the shifted close.
  const spot = rawSpot === null || rawSpot === undefined || rawSpot === "" ? undefined : Number(rawSpot);

  return generateSignal({ hourly: gold.candles, daily, macro, now: new Date(), shift, spot, candlesAsOf: gold.asOf });
}
