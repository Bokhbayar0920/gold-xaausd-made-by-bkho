/**
 * Market context for the dashboard: the price, the daily range, the trend line, the macro drivers
 * and the scheduled international news (US releases). A pure function, so the same inputs always
 * give the same answer.
 *
 * This is NOT where trades come from. The trade decision (entry, stop loss, take profit) is made
 * only by the setup engines in lib/signal/setups, whose patterns come from the books in
 * "pdf books/": Murphy and Lien (see lib/signal/setups/types.ts). The news calendar also gates the
 * Strict Trend setups: no scalp or day setup triggers around a high-impact release (setups/engine.ts
 * SETUP_RULES). The Range engine has no news gate.
 */
import { shiftCandles } from "../candles";
import { dollarRow, eventRow, yieldRow } from "../macro";
import type { FullSignal } from "../market-api";
import { eventRiskAt } from "../risk";
import type { MacroSnapshot } from "../server/market-data";
import type { Candle, TrendKind } from "../types";
import { nextScheduledEvent, upcomingEvents } from "./calendar";
import { atr, ema, last } from "./indicators";
import { DEFAULT_MODE, type TradingMode } from "./modes";

const HOUR = 3600;
const finite = (x: number | undefined): x is number => typeof x === "number" && Number.isFinite(x);

const TREND_LABEL: Record<TrendKind, string> = {
  up: "Uptrend",
  down: "Downtrend",
  recovering: "Recovering",
  "pulling-back": "Pulling back",
  unclear: "Trend unclear",
};

export interface SignalInput {
  /** Scalp or day trade (default: day trade). */
  mode?: TradingMode;
  /** H1 candles (futures), oldest first, may include the forming bar. */
  hourly: Candle[];
  /** D1 candles (futures), oldest first, may include today's forming bar. */
  daily: Candle[];
  macro: MacroSnapshot;
  now: Date;
  /** spot − futures, applied to every price. 0 leaves prices in futures terms. */
  shift: number;
  /**
   * Live spot price, if known. Used as the current price instead of the
   * last (delayed) futures close. Ignored if it's more than 2% from the shifted close.
   */
  spot?: number;
  candlesAsOf: string;
}

/** The market part of the signal: the setups and the data source are added by lib/server/signal-service.ts. */
export type EngineSignal = Omit<FullSignal, "setups" | "dataSource" | "dataNote">;

export function generateSignal(input: SignalInput): EngineSignal {
  const nowSec = input.now.getTime() / 1000;
  const hourly = shiftCandles(input.hourly, input.shift);
  const daily = shiftCandles(input.daily, input.shift);
  const lastClose = hourly[hourly.length - 1].close;
  const price =
    input.spot !== undefined && Number.isFinite(input.spot) && Math.abs(input.spot - lastClose) <= lastClose * 0.02 ? input.spot : lastClose;
  const hClosed = hourly.filter((c) => c.time + HOUR <= nowSec);
  const dClosed = daily.filter((c) => c.time + 24 * HOUR <= nowSec);
  const dCloses = dClosed.map((c) => c.close);

  const ema20D = last(ema(dCloses, 20));
  const ema50D = last(ema(dCloses, 50));
  const atrH1 = last(atr(hClosed, 14));
  const atrDRaw = last(atr(dClosed, 14));
  // Fall back to scaled hourly ATR if daily history is short (~23 trading hours a day).
  const atrD = finite(atrDRaw) ? atrDRaw : finite(atrH1) ? atrH1 * Math.sqrt(23) : price * 0.015;

  // Trend line: price and the 20-day EMA against the 50-day EMA.
  const trendKind: TrendKind =
    !finite(ema20D) || !finite(ema50D)
      ? "unclear"
      : price > ema50D && ema20D > ema50D
        ? "up"
        : price < ema50D && ema20D < ema50D
          ? "down"
          : price > ema50D
            ? "recovering"
            : "pulling-back";
  const weekHigh = Math.max(...hourly.map((c) => c.high));
  const weekLow = Math.min(...hourly.map((c) => c.low));
  const fromLow = ((price - weekLow) / weekLow) * 100;
  const fromHigh = ((price - weekHigh) / weekHigh) * 100;
  const rangePart = fromLow >= -fromHigh ? `Up ${fromLow.toFixed(1)}% from the 7-day low` : `Down ${Math.abs(fromHigh).toFixed(1)}% from the 7-day high`;
  const emaSide = finite(ema50D) ? `, ${price >= ema50D ? "above" : "below"} the 50-day EMA` : "";

  // International news: the scheduled US releases (Fed, CPI, payrolls) from the calendar.
  const scheduled = nextScheduledEvent(input.now);
  const expectedMove = `$${Math.round(0.5 * atrD)}–${Math.round(0.9 * atrD)}`;
  const nextEvent = scheduled ? { ...scheduled, expectedMove } : null;
  const eventInWindow = eventRiskAt(nextEvent, input.now.getTime()) > 0;
  const bias = trendKind === "up" ? "bullish" : trendKind === "down" ? "bearish" : "neutral";

  return {
    access: "full",
    mode: input.mode ?? DEFAULT_MODE,
    generatedAt: input.now.toISOString(),
    dataAsOf: {
      candles: input.candlesAsOf,
      macro: input.macro.indicators.dxy?.asOf ?? input.macro.indicators.us10y?.asOf ?? null,
    },
    priceBasis: { kind: input.shift !== 0 ? "spot" : "futures", shift: input.shift },
    price,
    market: {
      symbol: "XAU/USD",
      asOf: input.now.toISOString(),
      dailyAtr: Math.round(atrD),
      trend: {
        bias,
        label: TREND_LABEL[trendKind],
        summary: `${rangePart}${emaSide}`,
        kind: trendKind,
        range:
          fromLow >= -fromHigh
            ? { from: "low", pct: Math.round(fromLow * 10) / 10 }
            : { from: "high", pct: Math.round(Math.abs(fromHigh) * 10) / 10 },
        ...(finite(ema50D) ? { ema50: { side: price >= ema50D ? ("above" as const) : ("below" as const) } } : {}),
      },
      nextEvent,
      upcomingEvents: upcomingEvents(input.now, 7 * 24 * 3_600_000).map((e) => ({
        name: e.name,
        time: e.time,
        riskWeight: e.riskWeight,
        expectedMove,
      })),
    },
    // The macro drivers behind the news: the dollar, the 10-year yield and the next release.
    fundamentals: [
      dollarRow(input.macro.indicators.dxy, input.macro.errors.dxy),
      yieldRow(input.macro.indicators.us10y, input.macro.errors.us10y),
      eventRow(nextEvent, eventInWindow),
    ],
  };
}
