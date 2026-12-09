"use client";

/**
 * M5 candles with the whole R003 setup drawn on them: the H1/H4/D1 key zone, the swept swing, the sweep extreme, the BOS
 * level, the M5 FVG / order-block zone, the entry, the fixed SL and TP (as risk and reward bands) and markers for the
 * sweep, the BOS and the entry. Display only: it computes nothing, it draws the published structure.
 */
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type IPrimitivePaneRenderer,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type ISeriesPrimitive,
  type SeriesAttachedParameter,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef } from "react";
import type { PaBasis } from "@/lib/signal/v2/pa/explain";
import type { Side } from "@/lib/signal/v2/pa/types";
import type { Candle } from "@/lib/types";

export interface PaOverlay {
  side: Side;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  /** Absent for ledger rows written before the structure was kept: then only the three levels are drawn. */
  basis: PaBasis | null;
  /** Epoch seconds the trade was published: the risk / reward bands start here. */
  fromSec: number;
}

export const PA_COLORS = {
  bull: "#2be38a",
  bear: "#ff4f64",
  grid: "#29354855",
  axis: "#293548",
  text: "#94a3b8",
  entry: "#739cff",
  keyZone: "#a78bfa",
  zone: "#fbbf24",
  swept: "#f472b6",
  bos: "#22d3ee",
};

interface Band {
  from: number;
  low: number;
  high: number;
  fill: string;
  edge: string;
}

type Draw = IPrimitivePaneRenderer["draw"];

/** Filled rectangles in price (rows) and time (columns), from a start time to the right edge of the pane. */
class BandPrimitive implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time> | null = null;
  bands: Band[] = [];
  attached(p: SeriesAttachedParameter<Time>) {
    this.p = p;
  }
  detached() {
    this.p = null;
  }
  set(bands: Band[]) {
    this.bands = bands;
    this.p?.requestUpdate();
  }
  paneViews() {
    const draw: Draw = (target) => {
      const p = this.p;
      if (!p) return;
      target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr, bitmapSize }) => {
        for (const b of this.bands) {
          const y1 = p.series.priceToCoordinate(b.high);
          const y2 = p.series.priceToCoordinate(b.low);
          if (y1 === null || y2 === null) continue;
          const x = p.chart.timeScale().timeToCoordinate(b.from as UTCTimestamp);
          const left = Math.max(0, x === null ? 0 : x * hr);
          const top = Math.min(y1, y2) * vr;
          const h = Math.max(1, Math.abs(y2 - y1) * vr);
          ctx.fillStyle = b.fill;
          ctx.fillRect(left, top, bitmapSize.width - left, h);
          ctx.strokeStyle = b.edge;
          ctx.lineWidth = 1;
          ctx.strokeRect(left + 0.5, top + 0.5, bitmapSize.width - left - 1, h - 1);
        }
      });
    };
    return [{ zOrder: () => "bottom" as const, renderer: () => ({ draw }) }];
  }
}

const hex = (c: string, a: number) => c + Math.round(a * 255).toString(16).padStart(2, "0");

export function PaChart({ candles, overlay, className }: { candles: Candle[]; overlay: PaOverlay | null; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lines = useRef<IPriceLine[]>([]);
  const bands = useRef<BandPrimitive | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const c = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: PA_COLORS.text, fontSize: 12 },
      grid: { vertLines: { color: PA_COLORS.grid }, horzLines: { color: PA_COLORS.grid } },
      rightPriceScale: { borderColor: PA_COLORS.axis },
      timeScale: { borderColor: PA_COLORS.axis, timeVisible: true, secondsVisible: false, rightOffset: 6 },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const s = c.addSeries(CandlestickSeries, {
      upColor: "rgba(43, 227, 138, 0)",
      borderUpColor: PA_COLORS.bull,
      wickUpColor: PA_COLORS.bull,
      downColor: PA_COLORS.bear,
      borderDownColor: PA_COLORS.bear,
      wickDownColor: PA_COLORS.bear,
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
    });
    const prim = new BandPrimitive();
    s.attachPrimitive(prim);
    chart.current = c;
    series.current = s;
    bands.current = prim;
    markers.current = createSeriesMarkers(s, []);
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
      bands.current = null;
      markers.current = null;
      lines.current = [];
    };
  }, []);

  useEffect(() => {
    series.current?.setData(candles.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })));
  }, [candles]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    for (const l of lines.current) s.removePriceLine(l);
    lines.current = [];
    const times = new Set(candles.map((b) => b.time));
    const first = candles[0]?.time ?? 0;
    const snap = (t: number) => Math.floor(t / 300) * 300;
    const inView = (t: number) => times.has(snap(t));
    const line = (price: number | null | undefined, color: string, title: string, style: LineStyle = LineStyle.Solid, width: 1 | 2 = 1) => {
      if (price !== null && price !== undefined && Number.isFinite(price)) lines.current.push(s.createPriceLine({ price, color, title, lineStyle: style, lineWidth: width, axisLabelVisible: true }));
    };
    const bandList: Band[] = [];
    const marks: SeriesMarker<Time>[] = [];
    if (overlay) {
      const { basis: b, side } = overlay;
      const buy = side === "BUY";
      if (b) {
        const kz = b.keyZone;
        bandList.push({ from: Math.max(first, kz.swingTime), low: kz.low, high: kz.high, fill: hex(PA_COLORS.keyZone, 0.14), edge: hex(PA_COLORS.keyZone, 0.6) });
        const zl = Math.min(b.zone.low, b.zone.high);
        const zh = Math.max(b.zone.low, b.zone.high);
        bandList.push({ from: Math.max(first, b.zone.time), low: zl, high: zh, fill: hex(PA_COLORS.zone, 0.2), edge: hex(PA_COLORS.zone, 0.8) });
        line(kz.swingPrice, PA_COLORS.keyZone, `${kz.tf} swing`, LineStyle.Dotted);
        line(b.sweep.sweptLevel, PA_COLORS.swept, "Swept level", LineStyle.Dashed);
        line(b.sweep.extreme, PA_COLORS.swept, "Sweep wick", LineStyle.Dotted);
        line(b.bos.sweptSwing, PA_COLORS.bos, "BOS level", LineStyle.Dashed);
        if (inView(b.sweep.time)) marks.push({ time: snap(b.sweep.time) as UTCTimestamp, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: PA_COLORS.swept, text: "Sweep" });
        if (inView(b.bos.time)) marks.push({ time: snap(b.bos.time) as UTCTimestamp, position: buy ? "aboveBar" : "belowBar", shape: "circle", color: PA_COLORS.bos, text: "BOS" });
      }
      const entryT = b ? snap(b.trigger.closeTime) : snap(overlay.fromSec);
      const from = Math.max(first, entryT);
      bandList.push({ from, low: Math.min(overlay.entry, overlay.takeProfit), high: Math.max(overlay.entry, overlay.takeProfit), fill: hex(PA_COLORS.bull, 0.1), edge: hex(PA_COLORS.bull, 0.35) });
      bandList.push({ from, low: Math.min(overlay.entry, overlay.stopLoss), high: Math.max(overlay.entry, overlay.stopLoss), fill: hex(PA_COLORS.bear, 0.1), edge: hex(PA_COLORS.bear, 0.35) });
      line(overlay.entry, PA_COLORS.entry, "Entry", LineStyle.Solid, 2);
      line(overlay.stopLoss, PA_COLORS.bear, "SL", LineStyle.Solid, 2);
      line(overlay.takeProfit, PA_COLORS.bull, "TP", LineStyle.Solid, 2);
      if (times.has(entryT)) marks.push({ time: entryT as UTCTimestamp, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: PA_COLORS.entry, text: buy ? "BUY" : "SELL" });
    }
    bands.current?.set(bandList);
    marks.sort((a, c) => (a.time as number) - (c.time as number));
    markers.current?.setMarkers(marks);
  }, [overlay, candles]);

  return <div ref={box} className={className} role="img" aria-label="M5 chart with the setup's key zone, sweep, BOS, entry zone, entry, stop loss and take profit" />;
}
