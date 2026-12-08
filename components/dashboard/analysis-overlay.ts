/**
 * Draws the engine's measurements (SetupExplain, lib/signal/live/explain.ts) on a lightweight-charts chart:
 * the 20 / 50 EMA, the detector's impulse leg, compression box or swept level, the bias chart's swing pivots,
 * the trigger bar, and the bias chart's ADX with its 20 gate in its own pane. It draws only what the engine
 * computed (nothing is derived here) and returns a function that removes everything it added.
 */
import {
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "@/lib/types";
import type { SetupExplain } from "@/lib/signal/live/types";

/** Overlay colors: the engine's own measurements, kept apart from the green / red / blue trade levels. */
export const A = { ema20: "#e9b949", ema50: "#b48cff", structure: "#94a3b8", leg: "#739cff", box: "#94a3b8", swept: "#ffb020", adx: "#e9b949", gate: "#ff4f6499" };

export interface OverlayLabels {
  marks: { trigger: string; impulse: string };
  legend: { adx: (htf: string) => string };
}

export interface OverlayInput {
  chart: IChartApi;
  markers: ISeriesMarkersPluginApi<Time>;
  /** The chart's candles, oldest first (the grid every point is snapped to). */
  history: Candle[];
  period: number;
  ex: SetupExplain;
  dir: "BUY" | "SELL" | "WAIT";
  /** Name of the bias chart, for the ADX pane's title. */
  htf: string;
  labels: OverlayLabels;
  colors: { bull: string; bear: string };
}

export function drawAnalysis({ chart, markers: plugin, history, period, ex, dir, htf, labels, colors }: OverlayInput): () => void {
  const times = history.map((c) => c.time);
  const first = times[0];
  /** The chart bar that opens at or just before `t` (null: before the history, or not on this chart's grid). */
  const snap = (t: number): number | null => {
    if (t < first) return null;
    let lo = 0, hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return t - times[lo] < period ? times[lo] : null;
  };
  const made: ISeriesApi<"Line">[] = [];
  const line = (points: { time: number; value: number }[], color: string, width: 1 | 2, style: LineStyle = LineStyle.Solid) => {
    // One point per chart bar, strictly increasing in time.
    const data: { time: UTCTimestamp; value: number }[] = [];
    for (const p of points) {
      const t = snap(p.time);
      if (t === null || (data.length > 0 && t <= data[data.length - 1].time)) continue;
      data.push({ time: t as UTCTimestamp, value: p.value });
    }
    if (data.length < 2) return;
    const s = chart.addSeries(LineSeries, { color, lineWidth: width, lineStyle: style, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
    s.setData(data);
    made.push(s);
  };
  line(ex.ema20.map((p) => ({ time: p.time, value: p.value })), A.ema20, 1);
  line(ex.ema50.map((p) => ({ time: p.time, value: p.value })), A.ema50, 1);
  for (const sh of ex.shapes) {
    const [color, style] = sh.role === "pullback-leg" ? [A.leg, LineStyle.Solid] : sh.role === "swept-level" ? [A.swept, LineStyle.Dotted] : [A.box, LineStyle.Dashed];
    line(sh.points.map((p) => ({ time: p.time, value: p.price })), color, sh.role === "pullback-leg" ? 2 : 1, style);
  }

  // Markers: pivots sit on the exact chart bar that made them (the bias bar spans several), the rest on their own bar.
  const buy = dir === "BUY";
  const mk = labels.marks;
  const marks: SeriesMarker<Time>[] = [];
  for (const m of ex.marks) {
    const high = m.kind === "pivot-high";
    let at: number | null = null;
    if (m.span) {
      let best = Infinity;
      for (const c of history) {
        if (c.time < m.time || c.time >= m.time + m.span) continue;
        const d = Math.abs((high ? c.high : c.low) - m.price);
        if (d < best) { best = d; at = c.time; }
      }
    } else at = snap(m.time);
    if (at === null) continue;
    const time = at as UTCTimestamp;
    if (m.kind === "pivot-high" || m.kind === "pivot-low") marks.push({ time, position: high ? "aboveBar" : "belowBar", shape: "circle", color: A.structure, text: m.tag ?? "", size: 0.6 });
    else if (m.kind === "trigger") marks.push({ time, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: buy ? colors.bull : colors.bear, text: mk.trigger, size: 1 });
    else if (m.kind === "sweep") marks.push({ time, position: buy ? "belowBar" : "aboveBar", shape: "circle", color: A.swept, text: "", size: 0.8 });
    else if (m.kind === "impulse-high") marks.push({ time, position: buy ? "aboveBar" : "belowBar", shape: "circle", color: A.leg, text: mk.impulse, size: 0.8 });
    else marks.push({ time, position: buy ? "belowBar" : "aboveBar", shape: "circle", color: A.leg, text: "", size: 0.8 });
  }
  plugin.setMarkers(marks.sort((a, b) => (a.time as number) - (b.time as number)));

  // The gate that decided the bias: the bias chart's ADX in its own pane, against the 20 threshold.
  let adx: ISeriesApi<"Line"> | null = null;
  const pts: { time: UTCTimestamp; value: number }[] = [];
  for (const p of ex.htfAdx) {
    const tm = snap(p.time);
    if (tm !== null && (pts.length === 0 || tm > pts[pts.length - 1].time)) pts.push({ time: tm as UTCTimestamp, value: p.value });
  }
  if (pts.length > 1) {
    adx = chart.addSeries(LineSeries, { color: A.adx, lineWidth: 2, title: labels.legend.adx(htf), priceLineVisible: false, priceFormat: { type: "price", precision: 0, minMove: 1 },
      // Keep the 20 gate in view even when ADX sits far above it.
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
        const r = original();
        return r?.priceRange ? { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, 15), maxValue: r.priceRange.maxValue } } : r;
      },
    }, 1);
    adx.setData(pts);
    adx.createPriceLine({ price: 20, color: A.gate, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "20" });
    chart.panes()[1]?.setStretchFactor(0.25);
  }

  return () => {
    try {
      for (const s of made) chart.removeSeries(s);
      if (adx) chart.removeSeries(adx);
      if (chart.panes().length > 1) chart.removePane(1);
    } catch {
      /* already removed */
    }
    plugin.setMarkers([]);
  };
}
