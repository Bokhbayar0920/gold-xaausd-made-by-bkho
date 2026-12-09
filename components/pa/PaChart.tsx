"use client";

/** M5 candles with the R003 setup drawn on them: entry, fixed SL, fixed TP and the M5 FVG / order-block zone. */
import { CandlestickSeries, ColorType, createChart, CrosshairMode, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useRef } from "react";
import type { Candle } from "@/lib/types";

export interface PaLevels {
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  zone: { low: number; high: number; kind: string } | null;
}

const C = { bull: "#2be38a", bear: "#ff4f64", grid: "#29354855", axis: "#293548", text: "#94a3b8", info: "#739cff" };

export function PaChart({ candles, levels, className }: { candles: Candle[]; levels: PaLevels; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lines = useRef<IPriceLine[]>([]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const c = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: C.text, fontSize: 12 },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.axis },
      timeScale: { borderColor: C.axis, timeVisible: true, secondsVisible: false, rightOffset: 6 },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const s = c.addSeries(CandlestickSeries, {
      upColor: "rgba(43, 227, 138, 0)",
      borderUpColor: C.bull,
      wickUpColor: C.bull,
      downColor: C.bear,
      borderDownColor: C.bear,
      wickDownColor: C.bear,
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
    });
    chart.current = c;
    series.current = s;
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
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
    const add = (price: number | null, color: string, title: string, style: LineStyle = LineStyle.Solid) => {
      if (price !== null && Number.isFinite(price)) lines.current.push(s.createPriceLine({ price, color, title, lineStyle: style, lineWidth: 1, axisLabelVisible: true }));
    };
    add(levels.entry, C.info, "Entry");
    add(levels.stopLoss, C.bear, "SL");
    add(levels.takeProfit, C.bull, "TP");
    if (levels.zone) {
      add(levels.zone.high, C.text, `${levels.zone.kind} top`, LineStyle.Dashed);
      add(levels.zone.low, C.text, `${levels.zone.kind} bottom`, LineStyle.Dashed);
    }
  }, [levels]);

  return <div ref={box} className={className} role="img" aria-label="M5 chart with the setup's entry, stop loss, take profit and zone" />;
}
