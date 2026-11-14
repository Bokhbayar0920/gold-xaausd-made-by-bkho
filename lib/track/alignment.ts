/**
 * The 8-timeframe alignment behind a setup's "N/8 Timeframes Aligned" badge.
 *
 * For each chart (1m, 5m, 15m, 30m, 1H, 4H, 1D, 1W) it reads the last bar that had closed when the
 * setup triggered, with the same indicators the Strict Trend direction gate uses (ta.ts: Wilder's
 * ADX/DI and the 20 EMA, all causal, so later bars never change an earlier reading):
 *   aligned  the leading DI and the side of the 20 EMA both point the setup's way;
 *   strong   aligned, and ADX(14) above SETUP_RULES.minDirectionAdx and rising over
 *            SETUP_RULES.adxRiseBars bars (the direction gate's strength test).
 * A summary of the context, read-only: it doesn't decide or change any setup.
 */
import { CHART_TIMEFRAMES, TIMEFRAME_SECONDS, type ChartTimeframe } from "../candles";
import { SETUP_RULES } from "../signal/setups/engine";
import { dmi, ema, type Dmi } from "../signal/setups/ta";
import type { SetupSide } from "../signal/setups/types";
import type { TimeframeAlignment } from "../tier/access";
import type { Candle } from "../types";

interface ChartContext {
  bars: Candle[];
  dmi: Dmi;
  ema20: number[];
}

export type AlignmentContext = Partial<Record<ChartTimeframe, ChartContext>>;

/** Indicators for every chart, once (reused for every setup recorded in the same run). */
export function alignmentContext(bars: Partial<Record<ChartTimeframe, Candle[]>>): AlignmentContext {
  const out: AlignmentContext = {};
  for (const tf of CHART_TIMEFRAMES) {
    const b = bars[tf];
    if (!b?.length) continue;
    out[tf] = { bars: b, dmi: dmi(b), ema20: ema(b.map((c) => c.close), 20) };
  }
  return out;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Every chart's reading at `atMs` (a trigger time), for a setup on `side`. Always 8 entries, 1m first. */
export function alignmentAt(ctx: AlignmentContext, side: SetupSide, atMs: number): TimeframeAlignment[] {
  const atSec = atMs / 1000;
  const want = side === "long" ? "up" : "down";
  return CHART_TIMEFRAMES.map((tf): TimeframeAlignment => {
    const c = ctx[tf];
    const none = (reason: string): TimeframeAlignment => ({
      tf,
      data: false,
      direction: null,
      aligned: false,
      strong: false,
      adx: null,
      adxRising: false,
      diLeader: null,
      emaSide: null,
      reason,
    });
    if (!c) return none("No candles for this chart.");
    const period = TIMEFRAME_SECONDS[tf];
    // The last bar closed by the trigger time.
    let j = -1;
    for (let k = c.bars.length - 1; k >= 0; k--) {
      if (c.bars[k].time + period <= atSec) {
        j = k;
        break;
      }
    }
    const plus = j >= 0 ? c.dmi.plusDi[j] : NaN;
    const minus = j >= 0 ? c.dmi.minusDi[j] : NaN;
    const e = j >= 0 ? c.ema20[j] : NaN;
    if (j < 0 || !Number.isFinite(plus) || !Number.isFinite(minus) || !Number.isFinite(e)) {
      return none("Not enough history on this chart at the trigger time.");
    }
    const adx = c.dmi.adx[j];
    const before = j - SETUP_RULES.adxRiseBars >= 0 ? c.dmi.adx[j - SETUP_RULES.adxRiseBars] : NaN;
    const adxRising = adx > before;
    const diLeader = plus > minus ? "plus" : "minus";
    const close = c.bars[j].close;
    const emaSide = close > e ? "above" : "below";
    const direction = diLeader === "plus" && emaSide === "above" ? "up" : diLeader === "minus" && emaSide === "below" ? "down" : "mixed";
    const aligned = direction === want;
    const strong = aligned && adx > SETUP_RULES.minDirectionAdx && adxRising;
    const adxText = Number.isFinite(adx) ? `ADX ${r1(adx)}${adxRising ? " rising" : " falling"}` : "ADX n/a";
    const verdict = direction === "mixed" ? "mixed (DI and EMA disagree)" : `${direction}trend`;
    return {
      tf,
      data: true,
      direction,
      aligned,
      strong,
      adx: Number.isFinite(adx) ? r1(adx) : null,
      adxRising,
      diLeader,
      emaSide,
      reason: `${adxText} · ${diLeader === "plus" ? "+DI" : "−DI"} leads · close ${emaSide} the 20 EMA → ${verdict}${strong ? " (strong)" : ""}.`,
    };
  });
}
