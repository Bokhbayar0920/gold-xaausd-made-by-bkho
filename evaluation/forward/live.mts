// The product engine (lib/signal/live/engine.ts) as forward tracks LIVE and LIVEB (FORWARD_PROTOCOL.md section 2b).
// A forward-capable copy of evaluation/live-rules/replay.mts with the engine's current configuration (day-range stop buffer 0.2,
// 4h cooling-off, all three detectors, higher-chart ADX >= 20): it starts at a freeze, applies the news-window skip the product
// applies, and RECORDS a trade that is still open instead of dropping it. validate.mts checks it against the development replay.
// Offline paper tracking on demo-feed bars: not verified trading performance, never an order.
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import type { Candle } from "../../lib/types.ts";
import { dmi, mirror } from "../../lib/signal/setups/ta.ts";
import { biasAtIndex, cooldownBars, DETECTORS, price, series, type Priced, type Side } from "../../lib/signal/live/engine.ts";
import { BIAS_TIMEFRAME, LIVE_RULES as R } from "../../lib/signal/live/rules.ts";
import { FREEZE, newsBlocked, SPREAD, type Bars, type FTrade, type Track } from "./rules.mts";

export interface LiveInput { tf: ChartTimeframe; bars: Bars; htf: Bars; day: Bars }

/** The bias chart of each tracked chart, from the product's own table. */
export const biasOf = (tf: ChartTimeframe) => BIAS_TIMEFRAME[tf];

/** Index of the last bar of `b` closed by `closeSec`, scanning forward from `from`. */
function advance(b: Candle[], period: number, closeSec: number, from: number): number {
  let j = from;
  while (j + 1 < b.length && b[j + 1].time + period <= closeSec) j++;
  return b[j] && b[j].time + period <= closeSec ? j : -1;
}

export function replayLive(track: Track, inp: LiveInput, from: number = FREEZE): FTrade[] {
  if (track.kind !== "live") throw new Error(`${track.id} is not a live track`);
  const bracketOnly = track.id === "LIVEB";
  const { tf } = inp;
  const period = TIMEFRAME_SECONDS[tf];
  const hPeriod = TIMEFRAME_SECONDS[inp.htf.tf];
  const dPeriod = TIMEFRAME_SECONDS["1D"];
  const bars = inp.bars.bars;
  const htfBars = inp.htf.bars;
  const dayBars = inp.day.bars;
  const ltf = { long: series(bars), short: series(mirror(bars)) };
  const hs = { long: series(htfBars), short: series(mirror(htfBars)) };
  const atr = ltf.long.atr;
  const dayAtrSeries = dmi(dayBars).atr;
  const cool = cooldownBars(tf);
  const out: FTrade[] = [];
  const coolUntil: Record<Side, number> = { long: -1, short: -1 };
  let jh = 0;
  let jd = 0;
  for (let i = R.minBars; i < bars.length; i++) {
    const closeSec = bars[i].time + period;
    jh = Math.max(0, advance(htfBars, hPeriod, closeSec, jh));
    jd = Math.max(0, advance(dayBars, dPeriod, closeSec, jd));
    if (closeSec <= from || newsBlocked(tf, closeSec)) continue;
    if (SPREAD > R.maxSpreadAtr * atr[i]) continue;
    if (jd < R.minDayBars || !(dayAtrSeries[jd] > 0)) continue;
    const dayAtr = dayAtrSeries[jd];
    let hit: { side: Side; p: Priced; anchor: number } | null = null;
    for (const side of ["long", "short"] as Side[]) {
      if (i <= coolUntil[side]) continue;
      const b = biasAtIndex(hs[side], jh);
      if (!b.up || !(b.adx !== null && b.adx >= 20)) continue;
      for (const detect of DETECTORS) {
        const raw = detect(ltf[side], i);
        if (!raw) continue;
        const priced = price(raw, ltf[side].b[i].close, atr[i], SPREAD, dayAtr);
        if ("no" in priced) continue;
        hit = { side, p: priced.ok, anchor: raw.anchor };
        break;
      }
      if (hit) break;
    }
    if (!hit) continue;
    const { side, p, anchor } = hit;
    const s = ltf[side];
    const risk = p.fill - p.stop;
    const sign = side === "long" ? 1 : -1;
    const t: FTrade = { key: `${track.id}:${tf}:${side}:${closeSec}`, track: track.id, tf, side, entryTime: closeSec, fill: sign * p.fill, stop: sign * p.stop, target: sign * p.target, risk, riskAtr: risk / atr[i], observedSpreadUsd: inp.bars.spreadUsd[i], status: "open" };
    let ended = -1;
    for (let k = i + 1; k < bars.length; k++) {
      const c = s.b[k];
      const stopped = c.low <= p.stop || (!bracketOnly && c.close < anchor);
      if (!stopped && c.high < p.target) continue;
      let exit: "stop" | "target" | "invalidation";
      let px: number;
      if (c.low <= p.stop) {
        exit = "stop";
        px = Math.min(p.stop, c.open);
      } else if (!bracketOnly && c.close < anchor) {
        exit = "invalidation";
        px = c.close;
      } else {
        exit = "target";
        px = p.target;
      }
      out.push({ ...t, status: "closed", exit, exitTime: bars[k].time, r: (px - p.fill) / risk });
      if (exit !== "target") coolUntil[side] = k + cool;
      ended = k;
      break;
    }
    if (ended < 0) {
      out.push(t);
      return out; // still open at the end of the data
    }
    i = ended;
  }
  return out;
}
