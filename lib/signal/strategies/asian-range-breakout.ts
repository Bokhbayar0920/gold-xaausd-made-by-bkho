/**
 * Strategy #5 (research, not live): Asian Range Breakout.
 *
 * Intraday charts only (1m, 5m, 15m, 30m, 1H: their bars fit inside the session); none on 4H, 1D or 1W.
 *   range      per UTC date, the bars opening and closing inside [00:00, 07:00) UTC. The session must be
 *              complete (a bar opening at 00:00 and one closing at 07:00; the first partial day of
 *              history is skipped). High and low are known only once the 07:00 bar has closed. Its height
 *              must be 0.3-2.5 × ATR at the last session bar (`minRangeAtr`, `maxRangeAtr`).
 *   window     bars opening at or after 07:00 and closing by 17:00 UTC the same date
 *              (`breakoutWindowEndHourUtc`).
 *   one shot   the day's first close outside the range decides it: a decisive break in the setup's
 *              direction is a candidate, anything else (a close beyond the other side, or a weak close
 *              beyond this one) spends the day. At most one setup per chart and UTC date.
 * BUY at bar i: that first close is above the Asian high by at least 0.10 × ATR[i] (`minBreakCloseAtr`),
 *   a bull bar (close > open) closing in its upper half. Stop anchored at the Asian low:
 *   stop = low − (spread + 0.1 ATR); target = entry + 2 × risk + spread (R:R >= 2, spread <= 15% of risk).
 * SELL: the same on the mirrored bars (first close at least 0.10 ATR below the Asian low, a bear bar in
 *   its lower half, stop anchored at the Asian high).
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

export const ASIAN_RANGE_RULES = {
  asianStartHourUtc: 0,
  asianEndHourUtc: 7,
  breakoutWindowEndHourUtc: 17,
  minRangeAtr: 0.3,
  maxRangeAtr: 2.5,
  minBreakCloseAtr: 0.1,
} as const;

/** Charts whose bars fit inside the Asian session. */
export const ASIAN_RANGE_TIMEFRAMES: ReadonlySet<ChartTimeframe> = new Set(["1m", "5m", "15m", "30m", "1H"]);

const DAY = 86_400;
const HOUR = 3_600;

export interface AsianRange {
  /** UTC midnight of the date, unix seconds. */
  day: number;
  high: number;
  low: number;
  /** Index of the session's last bar (the one closing at 07:00). */
  end: number;
}

export interface AsianBreak {
  i: number;
  range: AsianRange;
}

/** Complete Asian ranges of the right height, by UTC date (side space: on mirrored bars, mirrored ranges). */
export function asianRanges(b: Candle[], tf: ChartTimeframe, atr: number[]): Map<number, AsianRange> {
  const out = new Map<number, AsianRange>();
  if (!ASIAN_RANGE_TIMEFRAMES.has(tf)) return out;
  const period = TIMEFRAME_SECONDS[tf];
  const start = ASIAN_RANGE_RULES.asianStartHourUtc * HOUR;
  const end = ASIAN_RANGE_RULES.asianEndHourUtc * HOUR;
  const open = new Map<number, { high: number; low: number; first: boolean; last: number }>();
  for (let k = 0; k < b.length; k++) {
    const day = Math.floor(b[k].time / DAY) * DAY;
    const rel = b[k].time - day;
    if (rel < start || rel + period > end) continue;
    const s = open.get(day) ?? { high: -Infinity, low: Infinity, first: rel === start, last: -1 };
    s.high = Math.max(s.high, b[k].high);
    s.low = Math.min(s.low, b[k].low);
    s.last = k;
    open.set(day, s);
    if (rel + period === end && s.first) {
      const height = s.high - s.low;
      const unit = atr[k];
      if (height >= ASIAN_RANGE_RULES.minRangeAtr * unit && height <= ASIAN_RANGE_RULES.maxRangeAtr * unit) out.set(day, { day, high: s.high, low: s.low, end: k });
    }
  }
  return out;
}

/**
 * Long side: each day's first close outside its Asian range within the breakout window, kept when it is
 * a decisive bullish break. Bars from `closed` on are still forming and never count.
 */
export function asianBreakouts(b: Candle[], tf: ChartTimeframe, atr: number[], closed: number): AsianBreak[] {
  if (!ASIAN_RANGE_TIMEFRAMES.has(tf)) return [];
  const period = TIMEFRAME_SECONDS[tf];
  const ranges = asianRanges(b, tf, atr);
  const decided = new Set<number>();
  const out: AsianBreak[] = [];
  for (let i = 0; i < closed; i++) {
    const day = Math.floor(b[i].time / DAY) * DAY;
    const rel = b[i].time - day;
    if (rel < ASIAN_RANGE_RULES.asianEndHourUtc * HOUR || rel + period > ASIAN_RANGE_RULES.breakoutWindowEndHourUtc * HOUR) continue;
    const r = ranges.get(day);
    if (!r || i <= r.end || decided.has(day)) continue;
    const bar = b[i];
    if (bar.close <= r.high && bar.close >= r.low) continue;
    decided.add(day); // the first close outside decides the day, whatever it is
    if (bar.close >= r.high + ASIAN_RANGE_RULES.minBreakCloseAtr * atr[i] && bar.close > bar.open && bar.close > (bar.high + bar.low) / 2) out.push({ i, range: r });
  }
  return out;
}

/** Every Asian-range breakout setup on one chart, both sides, priced and tracked to its outcome. */
export function scanAsianRangeBreakout({ tf, bars, dirTf, dirBars, nowSec, spread, from = 30 }: ScanInput): StrategySignal[] {
  if (!ASIAN_RANGE_TIMEFRAMES.has(tf)) return [];
  const period = TIMEFRAME_SECONDS[tf];
  const closed = closedBars(bars, period, nowSec);
  const dir = directionChart(dirBars, dirTf);
  const trade = dmi(bars); // ADX and ATR are the same on the mirror image
  const out: StrategySignal[] = [];
  for (const side of ["long", "short"] as SetupSide[]) {
    const b = side === "long" ? bars : mirror(bars);
    const ema20 = ema(
      b.map((c) => c.close),
      20,
    );
    const real = (v: number) => (side === "long" ? v : -v);
    for (const { i, range } of asianBreakouts(b, tf, trade.atr, closed)) {
      if (i < Math.max(30, from)) continue;
      const closeTime = b[i].time + period;
      if (!passesGates(tf, side, i, closeTime, trade.adx, b[i].close, ema20[i], trade.atr[i], dir)) continue;
      const priced = priceSetup({ stopAnchor: range.low, target: null }, b[i].close, trade.atr[i], spread);
      if (!priced) continue;
      const { doneAt, outcome } = trackOutcome(b, i, priced.stop, priced.target);
      const date = new Date(range.day * 1000).toISOString().slice(0, 10);
      out.push({
        id: `${tf}:asian-range-breakout:${side}:${bars[i].time}`,
        strategy: "asian-range-breakout",
        tf,
        directionTf: dirTf,
        side,
        index: i,
        triggeredAt: new Date(closeTime * 1000).toISOString(),
        levels: { entry: real(priced.fill), stopLoss: real(priced.stop), takeProfit: real(priced.target), rewardToRisk: priced.rr },
        outcome,
        doneAt,
        // One per chart and UTC date, either side: the key has no side on purpose.
        level: { key: `${tf}:asian:${date}`, price: real(range.high) },
      });
    }
  }
  return out;
}
