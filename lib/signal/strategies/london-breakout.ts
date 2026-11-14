/**
 * Strategy #6 (research, not live): London Breakout, the pre-London box broken in the London killzone.
 *
 * Intraday charts only (1m, 5m, 15m, 30m, 1H); none on 4H, 1D or 1W.
 *   box        per UTC date, the bars opening and closing inside [05:00, 07:00) UTC (late Asia, before
 *              London). Complete coverage required: a bar opening at 05:00 and one closing at 07:00.
 *              Known only once the 07:00 bar has closed. Its height must be 0.25-1.80 × the 1H ATR at
 *              07:00 (the ATR of the last 1H bar closed by then: one yardstick for every chart, so small
 *              bars don't distort it).
 *   window     bars opening at or after 07:00 and closing by 11:00 UTC the same date (`killzoneEndHourUtc`).
 *   one shot   the day's first close outside the box decides it: a decisive break in the setup's direction
 *              is a candidate, anything else (a close beyond the other side, or a weak close beyond this
 *              one) spends the day. At most one setup per chart and UTC date.
 * BUY at bar i: that first close is above the box high by at least 0.10 × the chart's ATR[i]
 *   (`minBreakCloseAtr`), a bull bar (close > open) closing in its upper half. Stop anchored at the box
 *   low: stop = low − (spread + 0.1 ATR); target = entry + 2 × risk + spread (R:R >= 2, spread <= 15% of risk).
 * SELL: the same on the mirrored bars (first close at least 0.10 ATR below the box low, a bear bar in its
 *   lower half, stop anchored at the box high).
 *
 * Filtered by the live Strict Trend gates (./gates.ts) at the breakout bar. Isolated: not one of the live
 * DETECTORS, so it never reaches the dashboard verdict or the alerts. Measure it with ./backtest.ts.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import { dmi, ema, mirror } from "../setups/ta";
import type { SetupSide } from "../setups/types";
import { closedBars, directionChart, passesGates, priceSetup, trackOutcome } from "./gates";
import type { ScanInput, StrategySignal } from "./types";

export const LONDON_RULES = {
  boxStartHourUtc: 5,
  boxEndHourUtc: 7,
  killzoneEndHourUtc: 11,
  minBoxAtr1H: 0.25,
  maxBoxAtr1H: 1.8,
  minBreakCloseAtr: 0.1,
} as const;

/** Charts whose bars fit inside the box. */
export const LONDON_TIMEFRAMES: ReadonlySet<ChartTimeframe> = new Set(["1m", "5m", "15m", "30m", "1H"]);

const DAY = 86_400;
const HOUR = 3_600;

export interface LondonBox {
  /** UTC midnight of the date, unix seconds. */
  day: number;
  high: number;
  low: number;
  /** Index of the box's last bar (the one closing at 07:00). */
  end: number;
}

export interface LondonBreak {
  i: number;
  box: LondonBox;
}

/** The 1H ATR at a moment: from the last 1H bar closed by `atSec` (NaN when none). */
export function hourlyAtrAt(hourly: Candle[], hourlyAtr: number[], atSec: number): number {
  let lo = 0;
  let hi = hourly.length - 1;
  let j = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (hourly[mid].time + HOUR <= atSec) {
      j = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return j >= 0 ? hourlyAtr[j] : NaN;
}

/** Complete pre-London boxes of the right height, by UTC date. `atr1HAt(day)`: the 1H ATR at 07:00 that day. */
export function londonBoxes(b: Candle[], tf: ChartTimeframe, atr1HAt: (day: number) => number): Map<number, LondonBox> {
  const out = new Map<number, LondonBox>();
  if (!LONDON_TIMEFRAMES.has(tf)) return out;
  const period = TIMEFRAME_SECONDS[tf];
  const start = LONDON_RULES.boxStartHourUtc * HOUR;
  const end = LONDON_RULES.boxEndHourUtc * HOUR;
  const open = new Map<number, { high: number; low: number; first: boolean }>();
  for (let k = 0; k < b.length; k++) {
    const day = Math.floor(b[k].time / DAY) * DAY;
    const rel = b[k].time - day;
    if (rel < start || rel + period > end) continue;
    const s = open.get(day) ?? { high: -Infinity, low: Infinity, first: rel === start };
    s.high = Math.max(s.high, b[k].high);
    s.low = Math.min(s.low, b[k].low);
    open.set(day, s);
    if (rel + period === end && s.first) {
      const height = s.high - s.low;
      const unit = atr1HAt(day);
      if (height >= LONDON_RULES.minBoxAtr1H * unit && height <= LONDON_RULES.maxBoxAtr1H * unit) out.set(day, { day, high: s.high, low: s.low, end: k });
    }
  }
  return out;
}

/**
 * Long side: each day's first close outside its box within the killzone, kept when it is a decisive
 * bullish break. Bars from `closed` on are still forming and never count.
 */
export function londonBreakouts(b: Candle[], tf: ChartTimeframe, atr: number[], closed: number, boxes: ReadonlyMap<number, LondonBox>): LondonBreak[] {
  if (!LONDON_TIMEFRAMES.has(tf)) return [];
  const period = TIMEFRAME_SECONDS[tf];
  const decided = new Set<number>();
  const out: LondonBreak[] = [];
  for (let i = 0; i < closed; i++) {
    const day = Math.floor(b[i].time / DAY) * DAY;
    const rel = b[i].time - day;
    if (rel < LONDON_RULES.boxEndHourUtc * HOUR || rel + period > LONDON_RULES.killzoneEndHourUtc * HOUR) continue;
    const box = boxes.get(day);
    if (!box || i <= box.end || decided.has(day)) continue;
    const bar = b[i];
    if (bar.close <= box.high && bar.close >= box.low) continue;
    decided.add(day); // the first close outside decides the day, whatever it is
    if (bar.close >= box.high + LONDON_RULES.minBreakCloseAtr * atr[i] && bar.close > bar.open && bar.close > (bar.high + bar.low) / 2) out.push({ i, box });
  }
  return out;
}

/** Every London-breakout setup on one chart, both sides, priced and tracked to its outcome. Needs `hourly`. */
export function scanLondonBreakout({ tf, bars, dirTf, dirBars, nowSec, spread, from = 30, hourly }: ScanInput): StrategySignal[] {
  if (!LONDON_TIMEFRAMES.has(tf) || !hourly?.length) return [];
  const period = TIMEFRAME_SECONDS[tf];
  const closed = closedBars(bars, period, nowSec);
  const dir = directionChart(dirBars, dirTf);
  const trade = dmi(bars); // ADX and ATR are the same on the mirror image
  const hourAtr = dmi(hourly).atr;
  const atr1HAt = (day: number) => hourlyAtrAt(hourly, hourAtr, day + LONDON_RULES.boxEndHourUtc * HOUR);
  const out: StrategySignal[] = [];
  for (const side of ["long", "short"] as SetupSide[]) {
    const b = side === "long" ? bars : mirror(bars);
    const ema20 = ema(
      b.map((c) => c.close),
      20,
    );
    const real = (v: number) => (side === "long" ? v : -v);
    for (const { i, box } of londonBreakouts(b, tf, trade.atr, closed, londonBoxes(b, tf, atr1HAt))) {
      if (i < Math.max(30, from)) continue;
      const closeTime = b[i].time + period;
      if (!passesGates(tf, side, i, closeTime, trade.adx, b[i].close, ema20[i], trade.atr[i], dir)) continue;
      const priced = priceSetup({ stopAnchor: box.low, target: null }, b[i].close, trade.atr[i], spread);
      if (!priced) continue;
      const { doneAt, outcome } = trackOutcome(b, i, priced.stop, priced.target);
      const date = new Date(box.day * 1000).toISOString().slice(0, 10);
      out.push({
        id: `${tf}:london-breakout:${side}:${bars[i].time}`,
        strategy: "london-breakout",
        tf,
        directionTf: dirTf,
        side,
        index: i,
        triggeredAt: new Date(closeTime * 1000).toISOString(),
        levels: { entry: real(priced.fill), stopLoss: real(priced.stop), takeProfit: real(priced.target), rewardToRisk: priced.rr },
        outcome,
        doneAt,
        // One per chart and UTC date, either side: the key has no side on purpose.
        level: { key: `${tf}:london:${date}`, price: real(box.high) },
      });
    }
  }
  return out;
}
