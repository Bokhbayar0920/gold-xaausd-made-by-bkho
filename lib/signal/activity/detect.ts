/**
 * Market Activity detectors (supplementary, informational; docs/market-activity.md). Pure and causal:
 * an event at bar i reads bars ≤ i only; its later status reads only bars that closed after it (and the
 * live price, for an immediate cancellation). Events describe what happened, never a BUY or SELL.
 *
 *   liquidity-sweep       a bar trades ≥ 0.1 ATR beyond the prior 12-bar high / low and closes back
 *                         inside. Confirmed when it closes in the outer 40% of its range away from the
 *                         swept level (a strong rejection), else developing until the next bar closes
 *                         beyond its close. Cancelled by a trade beyond the sweep extreme.
 *   rejection             a bar reaches within 0.25 ATR of the prior 12-bar high / low without sweeping
 *                         it, with a wick ≥ 60% of a range ≥ 0.6 ATR. Cancelled by a trade 0.1 ATR beyond.
 *   momentum-shift        the 9-EMA crosses the 21-EMA with RSI(14) on the same side of 50. Developing;
 *                         confirmed after 2 more closes with the EMAs still crossed; cancelled when they
 *                         cross back or price trades beyond the prior 12-bar extreme on the other side.
 *   range-edge            a 3-hour (36-bar) channel 2–6 ATR wide, and a bar reaching within 0.25 ATR of
 *                         its edge. Developing; confirmed when a close within 3 bars moves ≥ 0.5 ATR back
 *                         inside; cancelled by a trade 0.2 ATR beyond the edge.
 *   volatility-expansion  a bar ≥ 1.8 × the previous ATR, closing in its outer 25%, beyond the prior
 *                         12-bar range. Confirmed; cancelled by a trade beyond the bar's other end.
 * Every event expires after 12 bars of its chart if nothing cancelled it.
 *
 * Noise control: one event per kind, chart and side of the market within 3 bars (cooldown); events of
 * the same kind within 0.3 ATR of an earlier one's level in 12 bars are merged into it; opposite events
 * alternating within 6 bars collapse into a TWO-WAY / choppy state.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import { rsi } from "../indicators";
import { dmi, ema } from "../setups/ta";
import type { Candle } from "../../types";
import type { ActivityEvent, ActivityKind, ActivityStat, MarketActivity, TwoWayState } from "./types";

export const ACTIVITY_CONFIG = {
  timeframes: ["5m", "15m"] as ChartTimeframe[],
  lookback: 12,
  channelBars: 36,
  expireBars: 12,
  cooldownBars: 3,
  mergeAtr: 0.3,
  mergeBars: 12,
  twoWayBars: 6,
  /** Events shown: detected within this many bars of the last close. */
  showBars: 72,
  maxShown: 20,
  /** Statistics: a symmetric race of this many dollars on 5-minute bars, within 48 bars. */
  raceDollars: 5,
  raceBars: 48,
  /** Spread + commission + slippage per round trip (the app's assumptions). */
  costDollars: 0.47,
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const iso = (sec: number) => new Date(sec * 1000).toISOString();
const closeLoc = (c: Candle) => (c.high > c.low ? (c.close - c.low) / (c.high - c.low) : 0.5);

interface Raw extends ActivityEvent {
  index: number;
}

/** Every raw event on one chart's closed bars (before the noise control). */
export function detectChart(tf: ChartTimeframe, bars: Candle[], closed: number): Raw[] {
  const c = ACTIVITY_CONFIG;
  const period = TIMEFRAME_SECONDS[tf];
  const closes = bars.map((b) => b.close);
  const e9 = ema(closes, 9);
  const e21 = ema(closes, 21);
  const r = rsi(closes, 14);
  const { atr } = dmi(bars);
  const out: Raw[] = [];
  const add = (i: number, kind: ActivityKind, lean: 1 | -1, status: ActivityEvent["status"], ref: number, inv: number, description: string, invalidation: string) => {
    const at = iso(bars[i].time + period);
    out.push({ id: `${kind}:${tf}:${bars[i].time}:${lean > 0 ? "a" : "b"}`, kind, tf, detectedAt: at, status, statusAt: at, detectionPrice: r2(bars[i].close), referenceLevel: r2(ref), invalidationLevel: r2(inv), description, invalidation, merged: 0, lean, index: i });
  };
  for (let i = Math.max(c.channelBars, 30); i < closed; i++) {
    const x = bars[i];
    const a = atr[i - 1];
    if (!(a > 0)) continue;
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = i - c.lookback; k < i; k++) {
      hi = Math.max(hi, bars[k].high);
      lo = Math.min(lo, bars[k].low);
    }
    const range = x.high - x.low;
    const cl = closeLoc(x);
    const span = tf === "5m" ? "1-hour" : "3-hour";
    // Sweeps.
    if (x.low < lo - 0.1 * a && x.close > lo) {
      add(i, "liquidity-sweep", 1, cl >= 0.6 ? "confirmed" : "developing", lo, x.low, `Traded ${r2(lo - x.low)} below the prior ${span} low (${r2(lo)}) and closed back above it.`, `A trade below the sweep low ${r2(x.low)}.`);
    } else if (x.high > hi + 0.1 * a && x.close < hi) {
      add(i, "liquidity-sweep", -1, cl <= 0.4 ? "confirmed" : "developing", hi, x.high, `Traded ${r2(x.high - hi)} above the prior ${span} high (${r2(hi)}) and closed back below it.`, `A trade above the sweep high ${r2(x.high)}.`);
    } else if (range >= 0.6 * a) {
      // Rejections at the prior extreme without a sweep.
      const lowerWick = Math.min(x.open, x.close) - x.low;
      const upperWick = x.high - Math.max(x.open, x.close);
      if (x.low <= lo + 0.25 * a && x.low >= lo - 0.1 * a && lowerWick >= 0.6 * range) {
        add(i, "rejection", 1, "confirmed", lo, lo - 0.1 * a, `Long lower wick at the prior ${span} low (${r2(lo)}): price was pushed back from it.`, `A trade below ${r2(lo - 0.1 * a)}.`);
      } else if (x.high >= hi - 0.25 * a && x.high <= hi + 0.1 * a && upperWick >= 0.6 * range) {
        add(i, "rejection", -1, "confirmed", hi, hi + 0.1 * a, `Long upper wick at the prior ${span} high (${r2(hi)}): price was pushed back from it.`, `A trade above ${r2(hi + 0.1 * a)}.`);
      }
    }
    // Volatility expansion.
    if (range >= 1.8 * a && cl >= 0.75 && x.close > hi) {
      add(i, "volatility-expansion", 1, "confirmed", hi, x.low, `A ${r2(range / a)}× ATR bar closed above the prior ${span} high (${r2(hi)}).`, `A trade below the bar's low ${r2(x.low)}.`);
    } else if (range >= 1.8 * a && cl <= 0.25 && x.close < lo) {
      add(i, "volatility-expansion", -1, "confirmed", lo, x.high, `A ${r2(range / a)}× ATR bar closed below the prior ${span} low (${r2(lo)}).`, `A trade above the bar's high ${r2(x.high)}.`);
    }
    // Momentum shift.
    if (e9[i - 1] <= e21[i - 1] && e9[i] > e21[i] && r[i] > 50) {
      add(i, "momentum-shift", 1, "developing", e21[i], lo, `The 9-EMA crossed above the 21-EMA (${r2(e21[i])}) with RSI ${r[i].toFixed(0)}.`, `The EMAs crossing back, or a trade below ${r2(lo)}.`);
    } else if (e9[i - 1] >= e21[i - 1] && e9[i] < e21[i] && r[i] < 50) {
      add(i, "momentum-shift", -1, "developing", e21[i], hi, `The 9-EMA crossed below the 21-EMA (${r2(e21[i])}) with RSI ${r[i].toFixed(0)}.`, `The EMAs crossing back, or a trade above ${r2(hi)}.`);
    }
    // Range edge.
    let h36 = -Infinity;
    let l36 = Infinity;
    for (let k = i - c.channelBars; k < i; k++) {
      h36 = Math.max(h36, bars[k].high);
      l36 = Math.min(l36, bars[k].low);
    }
    const width = (h36 - l36) / a;
    if (width >= 2 && width <= 6) {
      const hours = (c.channelBars * TIMEFRAME_SECONDS[tf]) / 3600;
      if (x.low <= l36 + 0.25 * a && x.close >= l36 - 0.2 * a) {
        add(i, "range-edge", 1, "developing", l36, l36 - 0.2 * a, `Reached the low edge (${r2(l36)}) of the ${hours}-hour range ${r2(l36)}–${r2(h36)} (${width.toFixed(1)} ATR wide).`, `A trade below ${r2(l36 - 0.2 * a)} (out of the range).`);
      } else if (x.high >= h36 - 0.25 * a && x.close <= h36 + 0.2 * a) {
        add(i, "range-edge", -1, "developing", h36, h36 + 0.2 * a, `Reached the high edge (${r2(h36)}) of the ${hours}-hour range ${r2(l36)}–${r2(h36)} (${width.toFixed(1)} ATR wide).`, `A trade above ${r2(h36 + 0.2 * a)} (out of the range).`);
      }
    }
  }
  return out;
}

/** The status of a raw event at the last closed bar (and at the live price, if given). */
export function resolveStatus(e: Raw, bars: Candle[], closed: number, ema9: number[], ema21: number[], atr: number[], livePrice?: number | null): Raw {
  const c = ACTIVITY_CONFIG;
  const period = TIMEFRAME_SECONDS[e.tf];
  let status = e.status;
  let statusAt = e.statusAt;
  const beyond = (b: Candle) => (e.lean > 0 ? b.low <= e.invalidationLevel : b.high >= e.invalidationLevel);
  for (let k = e.index + 1; k < closed; k++) {
    const b = bars[k];
    const at = iso(b.time + period);
    if (beyond(b) || (e.kind === "momentum-shift" && (e.lean > 0 ? ema9[k] < ema21[k] : ema9[k] > ema21[k]))) {
      return { ...e, status: "invalidated", statusAt: at };
    }
    if (k - e.index >= c.expireBars) return { ...e, status: "expired", statusAt: at };
    if (status === "developing") {
      const moved = e.lean * (b.close - e.detectionPrice);
      if (e.kind === "momentum-shift" && k - e.index >= 2) {
        status = "confirmed";
        statusAt = at;
      } else if (e.kind === "range-edge" && k - e.index <= 3 && e.lean * (b.close - e.referenceLevel) >= 0.5 * (atr[k] || 0)) {
        status = "confirmed";
        statusAt = at;
      } else if (e.kind === "liquidity-sweep" && moved > 0) {
        status = "confirmed";
        statusAt = at;
      }
    }
  }
  // The live price crossing the cancel level cancels it at once (no waiting for the bar to close).
  if (livePrice !== null && livePrice !== undefined && Number.isFinite(livePrice) && (e.lean > 0 ? livePrice <= e.invalidationLevel : livePrice >= e.invalidationLevel)) {
    return { ...e, status: "invalidated", statusAt: new Date().toISOString() };
  }
  return { ...e, status, statusAt };
}

/** Cooldown and level de-duplication, oldest first. */
export function denoise(events: Raw[], atr: number[]): Raw[] {
  const c = ACTIVITY_CONFIG;
  const kept: Raw[] = [];
  for (const e of [...events].sort((a, b) => a.index - b.index)) {
    const a = atr[e.index] || 0;
    const same = kept.filter((k) => k.kind === e.kind && k.tf === e.tf && k.lean === e.lean);
    const merge = same.find((k) => e.index - k.index <= c.mergeBars && Math.abs(k.referenceLevel - e.referenceLevel) <= c.mergeAtr * a);
    if (merge) {
      merge.merged++;
      continue;
    }
    if (same.some((k) => e.index - k.index < c.cooldownBars)) continue;
    kept.push({ ...e });
  }
  return kept;
}

/** Opposite events alternating within a few bars: one two-way state, the members removed from the list. */
export function twoWay(events: Raw[], bars: Candle[], tf: ChartTimeframe): { states: TwoWayState[]; members: Set<string> } {
  const c = ACTIVITY_CONFIG;
  const sorted = [...events].sort((a, b) => a.index - b.index);
  const states: TwoWayState[] = [];
  const members = new Set<string>();
  let group: Raw[] = [];
  const flush = () => {
    if (group.length >= 2 && group.some((g) => g.lean > 0) && group.some((g) => g.lean < 0)) {
      const prices = group.flatMap((g) => [g.referenceLevel, g.detectionPrice]);
      states.push({
        tf,
        since: group[0].detectedAt,
        until: group[group.length - 1].detectedAt,
        events: group.length,
        kinds: [...new Set(group.map((g) => g.kind))],
        low: r2(Math.min(...prices)),
        high: r2(Math.max(...prices)),
      });
      for (const g of group) members.add(g.id);
    }
    group = [];
  };
  for (const e of sorted) {
    if (group.length && e.index - group[group.length - 1].index > c.twoWayBars) flush();
    group.push(e);
  }
  flush();
  void bars;
  return { states, members };
}

/** Symmetric race on 5-minute bars after each past event: +race in its implied direction before −race? */
export function measure(events: Raw[], bars5: Candle[], closed5: number, period: number): Map<string, { w: number; l: number; from: number; to: number }> {
  const c = ACTIVITY_CONFIG;
  const out = new Map<string, { w: number; l: number; from: number; to: number }>();
  for (const e of events) {
    const t0 = Date.parse(e.detectedAt) / 1000;
    let lo = 0;
    let hi = closed5;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (bars5[m].time < t0) lo = m + 1;
      else hi = m;
    }
    if (lo + c.raceBars >= closed5) continue; // follow-through window not complete yet
    let result: 1 | -1 | 0 = 0;
    for (let k = lo; k < lo + c.raceBars && k < closed5; k++) {
      const b = bars5[k];
      const fav = e.lean > 0 ? b.high - e.detectionPrice : e.detectionPrice - b.low;
      const adv = e.lean > 0 ? e.detectionPrice - b.low : b.high - e.detectionPrice;
      if (adv >= c.raceDollars) {
        result = -1; // a bar touching both counts against
        break;
      }
      if (fav >= c.raceDollars) {
        result = 1;
        break;
      }
    }
    if (result === 0) continue;
    const key = `${e.kind}|${e.tf}`;
    const s = out.get(key) ?? { w: 0, l: 0, from: t0, to: t0 };
    if (result > 0) s.w++;
    else s.l++;
    s.from = Math.min(s.from, t0);
    s.to = Math.max(s.to, t0);
    out.set(key, s);
  }
  void period;
  return out;
}

const KINDS: ActivityKind[] = ["liquidity-sweep", "rejection", "momentum-shift", "range-edge", "volatility-expansion"];

export interface ActivityInput {
  bars: Partial<Record<ChartTimeframe, Candle[]>>;
  now: Date;
  /** Live price (the broker's bid), for an immediate cancellation; optional. */
  livePrice?: number | null;
}

/** Index after the last bar that has closed by `nowSec`. */
function closedCount(bars: Candle[], period: number, nowSec: number): number {
  let n = bars.length;
  while (n > 0 && bars[n - 1].time + period > nowSec) n--;
  return n;
}

export function marketActivity({ bars, now, livePrice }: ActivityInput): MarketActivity {
  const c = ACTIVITY_CONFIG;
  const nowSec = Math.floor(now.getTime() / 1000);
  const b5 = bars["5m"];
  if (!b5 || b5.length < 120) {
    return { status: "unavailable", generatedAt: now.toISOString(), events: [], twoWay: [], stats: [], method: "" };
  }
  const closed5 = closedCount(b5, 300, nowSec);
  const events: ActivityEvent[] = [];
  const twoWayStates: TwoWayState[] = [];
  const stats: ActivityStat[] = [];
  for (const tf of c.timeframes) {
    const b = bars[tf];
    if (!b || b.length < 120) continue;
    const closed = closedCount(b, TIMEFRAME_SECONDS[tf], nowSec);
    const closes = b.map((x) => x.close);
    const e9 = ema(closes, 9);
    const e21 = ema(closes, 21);
    const { atr } = dmi(b);
    const clean = denoise(detectChart(tf, b, closed), atr);
    // Reliability over everything the loaded bars cover (complete windows only).
    const measured = measure(clean, b5, closed5, TIMEFRAME_SECONDS[tf]);
    for (const kind of KINDS) {
      const m = measured.get(`${kind}|${tf}`);
      const n = m ? m.w + m.l : 0;
      stats.push({
        kind,
        tf,
        sample: n,
        hitRate: n ? r2(m!.w / n) : null,
        baseline: 0.5,
        netPerEvent: n ? r2(((m!.w - m!.l) * c.raceDollars) / n - c.costDollars) : null,
        raceDollars: c.raceDollars,
        costDollars: c.costDollars,
        from: m ? iso(m.from) : null,
        to: m ? iso(m.to) : null,
      });
    }
    // What's shown: recent events with their status now.
    const recent = clean.filter((e) => e.index >= closed - c.showBars).map((e) => resolveStatus(e, b, closed, e9, e21, atr, livePrice));
    const { states, members } = twoWay(recent.filter((e) => e.status !== "invalidated"), b, tf);
    twoWayStates.push(...states);
    for (const e of recent) {
      if (members.has(e.id)) continue;
      const { index: _i, ...ev } = e;
      events.push(ev);
    }
  }
  events.sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt));
  return {
    status: "ok",
    generatedAt: now.toISOString(),
    events: events.slice(0, c.maxShown),
    twoWay: twoWayStates.sort((a, b) => Date.parse(b.until) - Date.parse(a.until)),
    stats,
    method: `Each past event: did price move $${c.raceDollars} one way before $${c.raceDollars} the other (5-minute bars, a bar touching both counts against), over the bars the server has loaded. Random = 50%. Net = that symmetric test after $${c.costDollars} costs; a measurement, not a strategy.`,
  };
}
