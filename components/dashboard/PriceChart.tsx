"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Calculator, Info, Maximize2, Minimize2 } from "lucide-react";
import styles from "./PriceChart.module.css";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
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
import type { LiveSetup, SetupExplain } from "@/lib/signal/live/types";
import { A, drawAnalysis } from "./analysis-overlay";
import type { SetupLevels } from "@/lib/signal/setups/types";
import type { Candle } from "@/lib/types";

/* Chart colors mirror the CSS tokens in app/globals.css. */
const C = {
  bull: "#2be38a",
  bear: "#ff4f64",
  grid: "#29354855",
  axis: "#293548",
  text: "#94a3b8",
  crosshair: "#739cff99",
  label: "#293548",
  // --color-info: the planned entry, apart from the green target and red stop.
  entry: "#739cff",
};

/** The lines to draw: each level on its own, so a plan with only an entry (or no target yet) still shows. */
export interface ChartLevels {
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
}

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

type LineKey = "tp" | "entry" | "sl" | "inv" | "ptrig" | "ptp" | "psl";

const toBar = (c: Candle) => ({ ...c, time: c.time as UTCTimestamp });

interface PriceChartProps {
  /**
   * The trade to draw (entry, stop, target): the position calculator's levels while it has a plan,
   * else the active setup's; null when there's none to show.
   */
  levels: ChartLevels | Pick<SetupLevels, "entry" | "stopLoss" | "takeProfit"> | null;
  /** Where the lines come from, named under the chart when it's the calculator. */
  levelsSource?: "calculator" | "setup" | null;
  /**
   * The live engine's answers (lib/signal/live), full tier only. When given, the chart draws the SELECTED
   * timeframe's locked Entry / SL / TP / Invalidation and nothing when it waits (the calculator's plan
   * still takes precedence).
   */
  liveSetups?: LiveSetup[];
  /** Controlled timeframe (the live matrix selects it); omitted: the chart keeps its own. */
  timeframe?: ChartTimeframe;
  onTimeframeChange?: (tf: ChartTimeframe) => void;
  /**
   * An UPCOMING_SETUP from the on-demand scan (full tier): drawn as faint dashed "projected" lines on its
   * own timeframe only, and only while that chart has no locked setup and the calculator has no plan.
   */
  previewPlan?: { tf: ChartTimeframe; triggerPrice: number; stopLoss: number; takeProfit: number } | null;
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
  levels: plannedLevels,
  liveSetups,
  timeframe: controlledTf,
  onTimeframeChange,
  previewPlan = null,
  levelsSource = null,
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
  const [ownTf, setOwnTf] = useState<ChartTimeframe>("1H");
  const timeframe = controlledTf ?? ownTf;
  const setTimeframe = (tf: ChartTimeframe) => {
    setOwnTf(tf);
    onTimeframeChange?.(tf);
  };
  const [hovered, setHovered] = useState<Candle | null>(null);
  const [lastBar, setLastBar] = useState<Candle | null>(null);
  const [showAnalysis, setShowAnalysis] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const fullscreenButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    fullscreenButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setExpanded(false); setFullscreenFailed(false); return; }
      if (event.key !== "Tab") return;
      const items = [...(shellRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), [tabindex="0"]') ?? [])];
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { root.style.overflow = previous; document.removeEventListener("keydown", onKey); fullscreenButton.current?.focus({ preventScroll: true }); };
  }, [expanded]);

  useEffect(() => {
    setCanFullscreen(Boolean(document.fullscreenEnabled && shellRef.current?.requestFullscreen));
    const changed = () => {
      const active = document.fullscreenElement === shellRef.current;
      setFullscreen(active);
      if (!active) fullscreenButton.current?.focus({ preventScroll: true });
    };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);

  const toggleFullscreen = async () => {
    setFullscreenFailed(false);
    if (expanded) { setExpanded(false); return; }
    try {
      if (document.fullscreenElement === shellRef.current) await document.exitFullscreen();
      else await shellRef.current?.requestFullscreen();
    } catch { setFullscreenFailed(true); setExpanded(true); }
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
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

  // The levels as plain numbers. The signal refreshes every few minutes with a new object, and
  // the calculator reports a new one on every edit; the lines only change when a value does.
  // The selected chart's locked live setup (BUY / SELL only; WAIT draws nothing).
  const liveSel = liveSetups?.find((l) => l.tf === timeframe && l.direction !== "WAIT" && l.entry !== null) ?? null;
  const setup: ChartLevels | Pick<SetupLevels, "entry" | "stopLoss" | "takeProfit"> | null =
    levelsSource === "calculator" ? plannedLevels : liveSetups ? liveSel : plannedLevels;
  const invalidation = setup === liveSel ? (liveSel?.invalidationLevel ?? null) : null;
  // What the engine measured for the locked setup shown (Premium; absent while waiting or under the calculator's plan).
  const hasExplain = setup === liveSel && Boolean(liveSel?.explain);
  const explain = hasExplain && showAnalysis ? (liveSel?.explain ?? null) : null;
  const explainKey = explain ? `${liveSel?.id}:${explain.ema20.at(-1)?.time ?? ""}:${explain.htfAdx.at(-1)?.value ?? ""}` : "";
  const explainRef = useRef<{ ex: SetupExplain | null; dir: LiveSetup["direction"]; htf: string }>({ ex: null, dir: "WAIT", htf: "" });
  useEffect(() => {
    explainRef.current = { ex: explain, dir: liveSel?.direction ?? "WAIT", htf: liveSel?.mtfAlignment.htf ?? "" };
  });
  const entry = setup?.entry ?? null;
  const target = setup?.takeProfit ?? null;
  const stop = setup?.stopLoss ?? null;
  // Stop loss and invalidation often sit within a few dollars: show only one axis label then, so they don't overlap.
  const invNearStop = invalidation !== null && stop !== null && Math.abs(invalidation - stop) < 0.0015 * Math.abs(entry ?? stop);
  // The scan's projected plan: its own chart only, never over a locked setup or the calculator's plan.
  const preview = previewPlan && previewPlan.tf === timeframe && !liveSel && levelsSource !== "calculator" ? previewPlan : null;
  const pTrig = preview?.triggerPrice ?? null;
  const pStop = preview?.stopLoss ?? null;
  const pTarget = preview?.takeProfit ?? null;
  const drawn = [target, entry, stop, invalidation, pTrig, pStop, pTarget].filter((v): v is number => v !== null);
  /** Latest levels for the autoscale callback, which is set once at chart creation. */
  const levelsRef = useRef<readonly number[]>(drawn);
  /** One price line per level, moved in place (a live entry moves every tick). */
  const overlaysRef = useRef<Partial<Record<LineKey, IPriceLine>>>({});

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
        fontSize: 12,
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
        vertLine: { color: C.crosshair, labelBackgroundColor: C.label, style: LineStyle.Dashed, width: 1 },
        horzLine: { color: C.crosshair, labelBackgroundColor: C.label, style: LineStyle.Dashed, width: 1 },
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
    markersRef.current = createSeriesMarkers(series, []);
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersRef.current = null;
      overlaysRef.current = {};
    };
  }, []);

  // Take profit, entry and stop loss: each line created, moved or removed as its own value changes.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    levelsRef.current = [target, entry, stop, invalidation, pTrig, pStop, pTarget].filter((v): v is number => v !== null);
    const lines = overlaysRef.current;
    const place = (key: LineKey, price: number | null, color: string, title: string, lineWidth: 1 | 2, style: LineStyle = LineStyle.Dashed, axisLabel = true) => {
      const existing = lines[key];
      if (price === null) {
        if (existing) series.removePriceLine(existing);
        delete lines[key];
      } else if (existing) existing.applyOptions({ price, axisLabelVisible: axisLabel });
      else lines[key] = series.createPriceLine({ price, color, title, lineStyle: style, lineWidth, axisLabelVisible: axisLabel });
    };
    place("tp", target, C.bull, "TP", 1);
    place("entry", entry, C.entry, "Entry", 2);
    place("sl", stop, C.bear, "SL", 1);
    place("inv", invalidation, "#ffb020", "Invalidation", 1, LineStyle.Dotted, !invNearStop);
    // Projected (not locked): faint, sparse dashes, titled as such.
    place("ptrig", pTrig, "rgba(120, 170, 255, 0.75)", "Trigger (proj.)", 1, LineStyle.SparseDotted);
    place("ptp", pTarget, "rgba(43, 227, 138, 0.55)", "TP (proj.)", 1, LineStyle.LargeDashed);
    place("psl", pStop, "rgba(255, 92, 92, 0.55)", "SL (proj.)", 1, LineStyle.LargeDashed);
  }, [entry, target, stop, invalidation, invNearStop, pTrig, pStop, pTarget]);

  // The engine's measurements for the locked setup, drawn by analysis-overlay.ts; redrawn when the setup or its
  // latest closed bar changes, not on every tick.
  useEffect(() => {
    const chart = chartRef.current;
    const candle = seriesRef.current;
    const plugin = markersRef.current;
    const { ex, dir, htf } = explainRef.current;
    if (!chart || !candle || !plugin) return;
    plugin.setMarkers([]);
    if (!ex || history.length === 0) return;
    const stop = drawAnalysis({ chart, markers: plugin, history, period, ex, dir, htf, labels: dict.analysis, colors: { bull: C.bull, bear: C.bear } });
    return () => {
      // Skip when the chart itself is being torn down.
      if (chartRef.current) stop();
    };
  }, [explainKey, history, period, dict.analysis]);

  // Load history when it arrives or the timeframe changes, plus the bars built from live trades since.
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    // Live-built bars on the history's own grid (a broker's H4/D1 bars follow its server clock).
    const candles = withSessionBars(history, rebucket(sessionRef.current, period, history[history.length - 1]?.time));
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
        : [historySource, drawn.length === 0 ? levelsNote : null].filter(Boolean).join(" ") || null;

  return (
    <div ref={shellRef} className={cn(styles.shell, expanded && styles.expanded, className)} role={expanded ? "dialog" : undefined} aria-modal={expanded ? true : undefined} aria-label={expanded ? t.title : undefined}>
    <Panel
      id="chart"
      title={t.title}
      className={styles.panel}
      bodyClassName={cn("flex flex-col", styles.body)}
      meta={
        <div className={styles.toolbar}>
          {headerExtra}
          {hasExplain && (
            <div className={styles.timeframes}>
              <button
                type="button"
                aria-pressed={showAnalysis}
                title={dict.analysis.showHint}
                onClick={() => setShowAnalysis((v) => !v)}
                className={cn("num text-xs", styles.timeframe, showAnalysis ? styles.selected : "text-fg-3 hover:text-fg-2")}
              >
                {dict.analysis.show}
              </button>
            </div>
          )}
          <div role="radiogroup" aria-label={t.timeframe} className={styles.timeframes}>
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
                    "num text-xs",
                    styles.timeframe,
                    selected ? styles.selected : "text-fg-3 hover:text-fg-2",
                  )}
                >
                  {key}
                </button>
              );
            })}
          </div>
          <button ref={fullscreenButton} type="button" onClick={() => canFullscreen ? toggleFullscreen() : setExpanded(!expanded)} aria-label={fullscreen || expanded ? t.exitFullscreen : t.fullscreen} aria-pressed={fullscreen || expanded} className={styles.expand}>
            {fullscreen || expanded ? <Minimize2 aria-hidden size={17} /> : <Maximize2 aria-hidden size={17} />}
          </button>
        </div>
      }
    >
      {/* OHLC readout: follows the crosshair, falls back to the live candle */}
      <div className={styles.readout} aria-live="off">
        {shown && (
          <>
            <span className={styles.readoutLabel}>{hovered ? t.hovered : t.current}<time className="num" dateTime={new Date(shown.time * 1000).toISOString()}>{new Date(shown.time * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC</time></span>
            <div className={styles.ohlc}>
            {(["open", "high", "low", "close"] as const).map((k) => (
              <span key={k} className={styles.ohlcItem}>
                {k[0].toUpperCase()}{" "}
                <span className={cn("num", shown.close >= shown.open ? "text-bull" : "text-bear")}>{fmtPrice(shown[k])}</span>
              </span>
            ))}
            </div>
          </>
        )}
      </div>
      {fullscreenFailed && <p role="status" className="mx-4 mb-3 text-xs text-risk">{t.fullscreenUnavailable}</p>}

      {notice && (
        <p
          role="status"
          className={cn(
            styles.notice,
            historyStatus === "error" ? "text-risk" : "text-fg-3",
          )}
        >
          <Info aria-hidden className="mt-px size-3.5 shrink-0" />
          {notice}
        </p>
      )}

      <div className={styles.plot} aria-busy={historyStatus === "loading"}>
        <div ref={containerRef} className="absolute inset-0" />
        {!lastBar && <div className={styles.empty} role="status"><Info aria-hidden size={20} /><span>{historyStatus === "loading" ? t.loading(timeframe) : historyStatus === "error" ? t.historyUnavailable : t.empty}</span></div>}
      </div>

      {/* Legend for the overlays drawn on the chart */}
      <ul className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line px-4 py-3 text-xs text-fg-2 sm:px-5">
        <li className="flex items-center gap-2">
          <span aria-hidden className="w-4 border-t-2 border-dashed border-info" />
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
        {liveSetups && (
          <li className="flex items-center gap-2">
            <span aria-hidden className="w-4 border-t border-dotted border-risk" />
            {dict.liveSetups.invalidation}
          </li>
        )}
        <li className="flex items-center gap-2">
          <span aria-hidden className="h-3 w-1.5 rounded-[1px] border border-bull" />
          {t.legend.up}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="h-3 w-1.5 rounded-[1px] bg-bear" />
          {t.legend.down}
        </li>
        {explain && (
          <>
            <li className="flex items-center gap-2"><span aria-hidden className="w-4 border-t" style={{ borderColor: A.ema20 }} />{dict.analysis.legend.ema20}</li>
            <li className="flex items-center gap-2"><span aria-hidden className="w-4 border-t" style={{ borderColor: A.ema50 }} />{dict.analysis.legend.ema50}</li>
            {explain.shapes.some((x) => x.role === "pullback-leg") && <li className="flex items-center gap-2"><span aria-hidden className="w-4 border-t-2" style={{ borderColor: A.leg }} />{dict.analysis.legend.leg}</li>}
            {explain.shapes.some((x) => x.role === "box-high") && <li className="flex items-center gap-2"><span aria-hidden className="w-4 border-t border-dashed" style={{ borderColor: A.box }} />{dict.analysis.legend.box}</li>}
            {explain.shapes.some((x) => x.role === "swept-level") && <li className="flex items-center gap-2"><span aria-hidden className="w-4 border-t border-dotted" style={{ borderColor: A.swept }} />{dict.analysis.legend.swept}</li>}
          </>
        )}
        {preview && (
          <li className="flex items-center gap-2 text-fg-3">
            <span aria-hidden className="w-4 border-t border-dashed border-fg-3" />
            {dict.scan.previewOnChart}
          </li>
        )}
        {levelsSource === "calculator" && drawn.length > 0 && (
          <li className="flex items-center gap-2 text-info">
            <Calculator aria-hidden className="size-3.5" />
            {t.legend.fromCalculator}
          </li>
        )}
      </ul>
    </Panel>
    </div>
  );
}
