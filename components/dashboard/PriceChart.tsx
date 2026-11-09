"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtPrice } from "@/lib/format";
import { useChartCandles } from "@/hooks/useChartCandles";
import {
  CHART_TIMEFRAMES,
  TIMEFRAME_SECONDS,
  applyTrade,
  candleStart,
  rebucket,
  shiftCandles,
  withSessionBars,
  type ChartTimeframe,
} from "@/lib/candles";
import type { SetupLevels } from "@/lib/signal/setups/types";
import type { Candle } from "@/lib/types";

/* Chart colors mirror the CSS tokens in app/globals.css. */
const C = {
  bull: "#2be38a",
  bear: "#ff4f64",
  grid: "#1d2330",
  axis: "#262e3d",
  text: "#6b7488",
  crosshair: "#364052",
  label: "#2a3242",
  entry: "#c9d1de",
};

/** Bars shown when a timeframe is first opened (the user can scroll back for more). */
const VISIBLE_BARS: Record<ChartTimeframe, number> = {
  "1m": 180,
  "5m": 150,
  "15m": 120,
  "30m": 120,
  "1H": 120,
  "4H": 90,
  "1D": 120,
  "1W": 104,
};

const toBar = (c: Candle) => ({ ...c, time: c.time as UTCTimestamp });

interface PriceChartProps {
  /** The one trade setup to draw (entry, stop, target); null when there's none to show. */
  levels: Pick<SetupLevels, "entry" | "stopLoss" | "takeProfit"> | null;
  /** Shown in the header next to the timeframe selector (the alerts bell). */
  headerExtra?: React.ReactNode;
  /** Why no levels are drawn (signed out, or Wait), shown under the readout. */
  levelsNote?: string | null;
  /** H1 history from /api/candles (empty while loading or if unavailable), already on spot. */
  hourly: Candle[];
  historyStatus: "loading" | "ready" | "error";
  historyError?: string;
  /** Futures-to-spot shift applied to `hourly`; the other timeframes get the same shift. */
  shift: number;
  /** Plain-language note on where the history comes from, shown under the readout. */
  historySource?: string;
  /** Latest trade from the WebSocket; null until the first one arrives. */
  livePrice: number | null;
  /** Trade time, UNIX ms. */
  liveTime: number | null;
  className?: string;
}

export function PriceChart({
  levels: setup,
  headerExtra,
  levelsNote,
  hourly,
  historyStatus: hourlyStatus,
  historyError: hourlyError,
  shift,
  historySource,
  livePrice,
  liveTime,
  className,
}: PriceChartProps) {
  const { t: dict } = useI18n();
  const t = dict.chart;
  const [timeframe, setTimeframe] = useState<ChartTimeframe>("1H");
  const [hovered, setHovered] = useState<Candle | null>(null);
  const [lastBar, setLastBar] = useState<Candle | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  /** The bar currently forming on screen, at the selected timeframe. */
  const lastRef = useRef<Candle | null>(null);
  /** One-minute bars built from live trades since the page opened, rolled up into whichever timeframe is shown. */
  const sessionRef = useRef<Candle[]>([]);
  /** Timeframe the view was last fitted for; refreshed data keeps the user's scroll and zoom. */
  const fittedForRef = useRef<string | null>(null);

  const period = TIMEFRAME_SECONDS[timeframe];
  const visibleBars = VISIBLE_BARS[timeframe];

  // History for the selected timeframe: 1H comes from the dashboard; the others are
  // loaded here and moved onto spot by the same shift.
  const other = useChartCandles(timeframe);
  const history = useMemo(
    () => (timeframe === "1H" ? hourly : shiftCandles(other.candles, shift)),
    [timeframe, hourly, other.candles, shift],
  );
  const historyStatus = timeframe === "1H" ? hourlyStatus : other.status;
  const historyError = timeframe === "1H" ? hourlyError : other.status === "error" ? other.error : undefined;

  // The setup as plain numbers. The signal refreshes every few minutes with a new
  // object; keying on the values redraws the lines only when a level moves.
  const levels = setup ? [setup.entry, setup.takeProfit, setup.stopLoss] : [];
  const levelKey = levels.join("|");
  /** Latest levels for the autoscale callback, which is set once at chart creation. */
  const levelsRef = useRef<readonly number[]>(levels);
  const overlaysRef = useRef<IPriceLine[]>([]);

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
      rightPriceScale: {
        borderColor: C.axis,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: {
        borderColor: C.axis,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
      },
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
      overlaysRef.current = [];
    };
  }, []);

  // Entry, take profit and stop loss: one setup, redrawn only when a level actually changes.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    overlaysRef.current.forEach((l) => series.removePriceLine(l));
    overlaysRef.current = [];
    levelsRef.current = [];
    if (levelKey === "") return; // no setup: nothing to draw

    const [entry, target, stop] = levelKey.split("|").map(Number);
    levelsRef.current = [entry, target, stop];
    const line = (price: number, color: string, title: string, lineStyle = LineStyle.Dashed) =>
      series.createPriceLine({
        price,
        color,
        title,
        lineStyle,
        lineWidth: 1,
        axisLabelVisible: true,
      });
    overlaysRef.current = [line(target, C.bull, "TP"), line(entry, C.entry, "Entry", LineStyle.Dotted), line(stop, C.bear, "SL")];
  }, [levelKey]);

  // Load history when it arrives or the timeframe changes, plus the bars built from live trades since.
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    const candles = withSessionBars(history, rebucket(sessionRef.current, period));
    series.setData(candles.map(toBar));
    // Fit once per timeframe, when its history arrives (not on the few live-built bars shown while it loads).
    if (history.length > 0 && fittedForRef.current !== timeframe) {
      fittedForRef.current = timeframe;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, candles.length - visibleBars),
        to: candles.length + 8,
      });
    }
    const last = candles.length > 0 ? { ...candles[candles.length - 1] } : null;
    lastRef.current = last;
    setLastBar(last);
  }, [history, period, visibleBars, timeframe]);

  // Stream each trade into the forming candle, opening a new one when the
  // period rolls over. Declared after the history effect so it re-applies the
  // latest trade on top of freshly loaded data; applying the same trade twice
  // is harmless.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || livePrice === null || liveTime === null) return;
    const seconds = liveTime / 1000;

    applyTrade(sessionRef.current, candleStart(seconds, 60), livePrice);

    const forming = lastRef.current ? [lastRef.current] : [];
    const bar = applyTrade(forming, candleStart(seconds, period), livePrice);
    if (!bar) return;
    lastRef.current = bar;
    series.update(toBar(bar));
    setLastBar({ ...bar });
  }, [livePrice, liveTime, history, period]);

  const shown = hovered ?? lastBar;

  // Say where the candles come from, or why they're missing and what's shown instead.
  const notice =
    historyStatus === "loading"
      ? t.loading(timeframe)
      : historyStatus === "error"
        ? t.unavailable(historyError ?? "unknown error", lastBar !== null)
        : [historySource, setup === null ? levelsNote : null].filter(Boolean).join(" ") || null;

  return (
    <Panel
      id="chart"
      title={t.title}
      className={className}
      bodyClassName="flex flex-col"
      meta={
        <div className="flex max-w-full items-center gap-2">
          {headerExtra}
          <div role="radiogroup" aria-label={t.timeframe} className="flex max-w-full overflow-x-auto rounded-md bg-raised p-0.5">
            {CHART_TIMEFRAMES.map((key) => {
              const selected = timeframe === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setTimeframe(key)}
                  className={cn(
                    "num shrink-0 rounded px-2 py-1 text-xs transition-colors sm:px-2.5",
                    selected ? "bg-line-strong font-semibold text-fg" : "text-fg-3 hover:text-fg-2",
                  )}
                >
                  {key}
                </button>
              );
            })}
          </div>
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
                <span className={cn("num", shown.close >= shown.open ? "text-bull" : "text-bear")}>{fmtPrice(shown[k])}</span>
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
          <span aria-hidden className="w-4 border-t border-dotted border-fg-2" />
          {t.legend.entry}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="w-4 border-t border-dashed border-bull" />
          {t.legend.target}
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
