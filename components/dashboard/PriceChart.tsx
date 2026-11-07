"use client";

import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type IPrimitivePaneRenderer,
  type ISeriesApi,
  type ISeriesPrimitive,
  type SeriesAttachedParameter,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtPrice } from "@/lib/format";
import { aggregateCandles, applyTrade, bucketStart, withSessionBars } from "@/lib/candles";
import type { Candle, TradePlan } from "@/lib/types";

/* Chart colors mirror the CSS tokens in app/globals.css. */
const C = {
  bull: "#2be38a",
  bear: "#ff4f64",
  grid: "#1d2330",
  axis: "#262e3d",
  text: "#6b7488",
  crosshair: "#364052",
  label: "#2a3242",
  zone: "rgba(43, 227, 138, 0.10)",
};

const TIMEFRAMES = [
  { key: "H1", hours: 1, visibleBars: 120 },
  { key: "H4", hours: 4, visibleBars: 90 },
] as const;
type Timeframe = (typeof TIMEFRAMES)[number]["key"];

/**
 * Series plugin that shades a horizontal price band (the entry zone)
 * behind the candles. Lightweight Charts has price lines but no bands.
 */
class PriceBand implements ISeriesPrimitive<Time> {
  private series: ISeriesApi<"Candlestick"> | null = null;

  constructor(
    private readonly from: number,
    private readonly to: number,
    private readonly color: string,
  ) {}

  attached({ series }: SeriesAttachedParameter<Time>) {
    this.series = series as ISeriesApi<"Candlestick">;
  }

  detached() {
    this.series = null;
  }

  paneViews() {
    const renderer: IPrimitivePaneRenderer = {
      draw: () => {},
      drawBackground: (target) => {
        const s = this.series;
        if (!s) return;
        const y1 = s.priceToCoordinate(this.from);
        const y2 = s.priceToCoordinate(this.to);
        if (y1 === null || y2 === null) return;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          context.fillStyle = this.color;
          context.fillRect(0, Math.min(y1, y2), mediaSize.width, Math.abs(y2 - y1));
        });
      },
    };
    return [{ zOrder: () => "bottom" as const, renderer: () => renderer }];
  }
}

const toBar = (c: Candle) => ({ ...c, time: c.time as UTCTimestamp });

interface PriceChartProps {
  /** Plan levels to draw; null for signed-out visitors (the server didn't send them). */
  levels: Pick<TradePlan, "entryZone" | "takeProfit" | "stopLoss"> | null;
  /** H1 history from /api/candles (empty while loading or if unavailable). */
  hourly: Candle[];
  historyStatus: "loading" | "ready" | "error";
  historyError?: string;
  /** Plain-language note on where the history comes from, shown under the readout. */
  historySource?: string;
  /** Latest trade from the WebSocket; null until the first one arrives. */
  livePrice: number | null;
  /** Trade time, UNIX ms. */
  liveTime: number | null;
  className?: string;
}

export function PriceChart({
  levels: plan,
  hourly,
  historyStatus,
  historyError,
  historySource,
  livePrice,
  liveTime,
  className,
}: PriceChartProps) {
  const { t: dict } = useI18n();
  const t = dict.chart;
  const [timeframe, setTimeframe] = useState<Timeframe>("H1");
  const [hovered, setHovered] = useState<Candle | null>(null);
  const [lastBar, setLastBar] = useState<Candle | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  /** The bar currently forming on screen, at the selected timeframe. */
  const lastRef = useRef<Candle | null>(null);
  /** H1 bars built from live trades. Kept apart so they survive H1/H4 switches. */
  const sessionRef = useRef<Candle[]>([]);
  /** Timeframe the view was last fitted for; refreshed data keeps the user's scroll and zoom. */
  const fittedForRef = useRef<string | null>(null);

  const tf = TIMEFRAMES.find((t) => t.key === timeframe)!;

  // Plan levels as plain numbers. The signal refreshes every few minutes with
  // a new object; keying on the values redraws overlays only when a level moves.
  const levels = plan
    ? [plan.entryZone.low, plan.entryZone.high, plan.takeProfit[0], plan.takeProfit[1], plan.stopLoss]
    : [];
  const levelKey = levels.join("|");
  /** Latest levels for the autoscale callback, which is set once at chart creation. */
  const levelsRef = useRef<readonly number[]>(levels);
  const overlaysRef = useRef<{ lines: IPriceLine[]; band: PriceBand | null }>({ lines: [], band: null });

  // Create the chart and crosshair legend once.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-plex-mono").trim();

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: C.text,
        fontFamily: mono || "monospace",
        fontSize: 11,
      },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.axis, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: C.axis, timeVisible: true, secondsVisible: false, rightOffset: 8 },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: C.crosshair, labelBackgroundColor: C.label },
        horzLine: { color: C.crosshair, labelBackgroundColor: C.label },
      },
    });

    // Hollow up candles, filled down candles: direction reads without color.
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "rgba(43, 227, 138, 0)",
      borderUpColor: C.bull,
      wickUpColor: C.bull,
      downColor: C.bear,
      borderDownColor: C.bear,
      wickDownColor: C.bear,
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
      // Keep every plan level on screen, not just the visible candles. Works for
      // longs and shorts alike: the range spans the lowest and highest level.
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const res = original();
        if (!res?.priceRange) return res;
        return {
          ...res,
          priceRange: {
            minValue: Math.min(res.priceRange.minValue, ...levelsRef.current),
            maxValue: Math.max(res.priceRange.maxValue, ...levelsRef.current),
          },
        };
      },
    });

    chart.subscribeCrosshairMove((param) => {
      const bar = param.seriesData.get(series) as Candle | undefined;
      setHovered(bar && "open" in bar ? bar : null);
    });

    chartRef.current = chart;
    seriesRef.current = series;
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      overlaysRef.current = { lines: [], band: null };
    };
  }, []);

  // Entry zone band and TP/SL lines. Redrawn only when a level actually changes.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    const old = overlaysRef.current;
    old.lines.forEach((l) => series.removePriceLine(l));
    if (old.band) series.detachPrimitive(old.band);
    overlaysRef.current = { lines: [], band: null };
    levelsRef.current = [];
    if (levelKey === "") return; // signed out: no levels to draw

    const [zoneLow, zoneHigh, tp1, tp2, stop] = levelKey.split("|").map(Number);
    levelsRef.current = [zoneLow, zoneHigh, tp1, tp2, stop];

    const band = new PriceBand(zoneLow, zoneHigh, C.zone);
    series.attachPrimitive(band);
    const line = (price: number, color: string, title: string, lineStyle = LineStyle.Dashed) =>
      series.createPriceLine({ price, color, title, lineStyle, lineWidth: 1, axisLabelVisible: true });
    overlaysRef.current = {
      band,
      lines: [
        line(tp2, C.bull, "TP2"),
        line(tp1, C.bull, "TP1"),
        line(zoneHigh, C.bull, "Entry", LineStyle.Dotted),
        line(zoneLow, C.bull, "", LineStyle.Dotted),
        line(stop, C.bear, "SL"),
      ],
    };
  }, [levelKey]);

  // Load history when it arrives or the timeframe changes.
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    const merged = withSessionBars(hourly, sessionRef.current);
    const candles = tf.hours === 1 ? merged : aggregateCandles(merged, tf.hours);
    series.setData(candles.map(toBar));
    if (candles.length > 0 && fittedForRef.current !== timeframe) {
      fittedForRef.current = timeframe;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, candles.length - tf.visibleBars),
        to: candles.length + 8,
      });
    }
    const last = candles.length > 0 ? { ...candles[candles.length - 1] } : null;
    lastRef.current = last;
    setLastBar(last);
  }, [hourly, tf.hours, tf.visibleBars, timeframe]);

  // Stream each trade into the forming candle, opening a new one when the
  // hour (or 4-hour block) rolls over. Declared after the history effect so
  // it re-applies the latest trade on top of freshly loaded data; applying
  // the same trade twice is harmless.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || livePrice === null || liveTime === null) return;

    applyTrade(sessionRef.current, bucketStart(liveTime, 1), livePrice);

    const forming = lastRef.current ? [lastRef.current] : [];
    const bar = applyTrade(forming, bucketStart(liveTime, tf.hours), livePrice);
    if (!bar) return;
    lastRef.current = bar;
    series.update(toBar(bar));
    setLastBar({ ...bar });
  }, [livePrice, liveTime, hourly, tf.hours]);

  const shown = hovered ?? lastBar;

  // Say where the candles come from, or why they're missing and what's shown instead.
  const notice =
    historyStatus === "loading"
      ? t.loading
      : historyStatus === "error"
        ? t.unavailable(historyError ?? "unknown error", lastBar !== null)
        : plan === null
          ? `${historySource ? `${historySource} ` : ""}${t.signInLevels}`
          : (historySource ?? null);

  return (
    <Panel
      id="chart"
      title={t.title}
      className={className}
      bodyClassName="flex flex-col"
      meta={
        <div role="radiogroup" aria-label={t.timeframe} className="flex rounded-md bg-raised p-0.5">
          {TIMEFRAMES.map((t) => (
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={timeframe === t.key}
              onClick={() => setTimeframe(t.key)}
              className={cn(
                "num rounded px-2.5 py-1 text-xs transition-colors",
                timeframe === t.key ? "bg-line-strong text-fg" : "text-fg-3 hover:text-fg-2",
              )}
            >
              {t.key}
            </button>
          ))}
        </div>
      }
    >
      {/* OHLC readout: follows the crosshair, falls back to the live candle */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-2 text-xs sm:px-5" aria-live="off">
        {shown && (
          <>
            <span className="text-fg-3">{hovered ? t.hovered : t.current}</span>
            {(["open", "high", "low", "close"] as const).map((k) => (
              <span key={k} className="text-fg-3">
                {k[0].toUpperCase()}{" "}
                <span className={cn("num", shown.close >= shown.open ? "text-bull" : "text-bear")}>
                  {fmtPrice(shown[k])}
                </span>
              </span>
            ))}
          </>
        )}
      </div>

      {notice && (
        <p
          role="status"
          className={cn(
            "mx-4 mb-2 flex items-start gap-2 text-xs sm:mx-5",
            historyStatus === "error" ? "text-risk" : "text-fg-3",
          )}
        >
          <Info aria-hidden className="mt-px size-3.5 shrink-0" />
          {notice}
        </p>
      )}

      <div className="relative min-h-[320px] flex-1 sm:min-h-[380px]">
        <div ref={containerRef} className="absolute inset-0" />
      </div>

      {/* Legend for the overlays drawn on the chart */}
      <ul className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line px-4 py-3 text-xs text-fg-2 sm:px-5">
        <li className="flex items-center gap-2">
          <span aria-hidden className="h-3 w-4 rounded-[2px] border border-dotted border-bull bg-bull/10" />
          {t.legend.entryZone}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="w-4 border-t border-dashed border-bull" />
          {t.legend.targets}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="w-4 border-t border-dashed border-bear" />
          {t.legend.stop}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="h-3 w-1.5 rounded-[1px] border border-bull" />
          {t.legend.up}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="h-3 w-1.5 rounded-[1px] bg-bear" />
          {t.legend.down}
        </li>
      </ul>
    </Panel>
  );
}
