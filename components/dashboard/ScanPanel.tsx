"use client";

/**
 * "Арилжаа шинжлэх / Scan Trade Setup": on demand, the live engine's rules over all eight charts
 * (/api/signal/scan, lib/signal/live/scanner.ts), one answer: ENTER NOW (locked, R:R >= 2),
 * UPCOMING (the exact candle close that would trigger it, with the projected plan) or NO TRADE (why,
 * and the breakout levels being watched). Free gets the state without prices (redacted on the server).
 * Display only: nothing is ever sent to a broker.
 */
import { ArrowDownRight, ArrowUpRight, Check, CircleSlash, Clock, Copy, Lock, Radar, RefreshCw, Zap } from "lucide-react";
import { useRef, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import type { ChartTimeframe } from "@/lib/candles";
import { fmtLevel } from "@/lib/format";
import type { ApiError, ScanResponse } from "@/lib/market-api";
import type { ScanStatus } from "@/lib/signal/live/scanner";

export interface ScanPreviewPlan {
  tf: ChartTimeframe;
  triggerPrice: number;
  stopLoss: number;
  takeProfit: number;
}

interface Props {
  getAccessToken?: () => Promise<string | null>;
  /** Show a timeframe on the chart (the scan's pick, or a row of the per-chart strip). */
  onSelectTf: (tf: ChartTimeframe) => void;
  /** The UPCOMING plan to draw dashed on the chart; null clears it. */
  onPreview: (plan: ScanPreviewPlan | null) => void;
  className?: string;
}

type State = { s: "idle" } | { s: "loading"; prev: ScanResponse | null } | { s: "ready"; data: ScanResponse } | { s: "error"; message: string; prev: ScanResponse | null };

const TONE: Record<ScanStatus, string> = {
  ENTER_NOW: "border-bull/50 bg-bull/10 text-bull",
  UPCOMING_SETUP: "border-info/50 bg-info/10 text-info",
  NO_TRADE: "border-line-strong bg-raised text-fg-2",
};
const ICON: Record<ScanStatus, typeof Zap> = { ENTER_NOW: Zap, UPCOMING_SETUP: Clock, NO_TRADE: CircleSlash };

export function ScanPanel({ getAccessToken, onSelectTf, onPreview, className }: Props) {
  const { t } = useI18n();
  const l = t.scan;
  const lt = t.liveSetups;
  const [state, setState] = useState<State>({ s: "idle" });
  const [copied, setCopied] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const data = state.s === "ready" ? state.data : state.s === "loading" || state.s === "error" ? state.prev : null;
  const busy = state.s === "loading";

  async function run() {
    setState({ s: "loading", prev: data });
    try {
      const token = await getAccessToken?.();
      const res = await fetch("/api/signal/scan", { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
      const body = (await res.json()) as ScanResponse | ApiError;
      if (!res.ok || "error" in body) {
        setState({ s: "error", message: res.status === 429 ? l.tooMany : l.error, prev: data });
        return;
      }
      setState({ s: "ready", data: body });
      if (body.timeframe) onSelectTf(body.timeframe);
      onPreview(
        body.access === "full" && body.status === "UPCOMING_SETUP" && body.timeframe && body.triggerPrice !== null && body.stopLoss !== null && body.takeProfit !== null
          ? { tf: body.timeframe, triggerPrice: body.triggerPrice, stopLoss: body.stopLoss, takeProfit: body.takeProfit }
          : null,
      );
    } catch {
      setState({ s: "error", message: l.error, prev: data });
    }
  }

  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
    } catch {
      setCopied(`fail:${key}`);
    }
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(null), 1800);
  }

  const full = data?.access === "full" ? data : null;
  const status = data?.status;
  const Icon = status ? ICON[status] : Radar;
  const buy = data?.direction === "BUY";

  const levels =
    full && full.entry !== null && full.stopLoss !== null && full.takeProfit !== null
      ? [
          { key: "entry", label: status === "UPCOMING_SETUP" ? `${lt.entry} (proj.)` : lt.entry, value: full.entry, cls: "text-info" },
          { key: "sl", label: lt.stopLoss, value: full.stopLoss, cls: "text-bear" },
          { key: "tp", label: lt.takeProfit, value: full.takeProfit, cls: "text-bull" },
          ...(full.invalidationLevel !== null ? [{ key: "inv", label: lt.invalidation, value: full.invalidationLevel, cls: "text-risk" }] : []),
        ]
      : [];
  const mt5Text = full && levels.length
    ? [
        `XAUUSD ${full.direction} · ${full.timeframe} · ${full.setupType ?? ""}${status === "UPCOMING_SETUP" ? " (pending trigger)" : ""}`,
        ...(status === "UPCOMING_SETUP" && full.triggerPrice !== null ? [`Trigger: ${full.timeframe} close ${full.whenToEnter?.side} ${full.triggerPrice.toFixed(2)}`] : []),
        `Entry ${full.entry!.toFixed(2)}`,
        `SL ${full.stopLoss!.toFixed(2)}`,
        `TP ${full.takeProfit!.toFixed(2)}`,
        ...(full.rewardToRisk !== null ? [`R:R 1:${full.rewardToRisk.toFixed(2)}`] : []),
      ].join("\n")
    : "";

  return (
    <Panel
      id="scan-setup"
      title={
        <span className="flex items-center gap-2">
          <Radar aria-hidden className="size-4 text-info" />
          {l.title}
          <span className="text-xs font-normal text-fg-3">· {l.sub}</span>
        </span>
      }
      className={className}
    >
      <div className="space-y-4 px-4 pb-4 sm:px-5">
        <p role="note" className="text-xs leading-relaxed text-fg-3">{l.untested}</p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={run}
            disabled={busy}
            aria-busy={busy}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-fg px-4 text-sm font-semibold text-canvas transition-colors hover:bg-fg/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-wait disabled:opacity-60"
          >
            <RefreshCw aria-hidden className={cn("size-4", busy && "motion-safe:animate-spin")} />
            {busy ? l.scanning : data ? l.rescan : l.button}
          </button>
          <p className="min-w-0 flex-1 text-xs text-fg-3">{data ? l.scannedAt(data.scannedAt) : l.intro}</p>
        </div>

        {state.s === "error" && (
          <p role="alert" className="text-xs text-bear">
            {state.message}
          </p>
        )}

        {data && status && (
          <div aria-live="polite" className={cn("space-y-3 border p-3 transition-opacity", busy && "opacity-60")}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span role="status" className={cn("inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold tracking-wide", TONE[status])}>
                <Icon aria-hidden className="size-3.5" />
                {l.status[status]}
              </span>
              {data.timeframe && (
                <span className="num text-sm font-semibold text-fg">
                  <span className="sr-only">{l.timeframe} </span>
                  {data.timeframe}
                </span>
              )}
              {data.direction && (
                <span className={cn("num flex items-center gap-1 text-sm font-semibold", buy ? "text-bull" : "text-bear")}>
                  {buy ? <ArrowUpRight aria-hidden className="size-4" /> : <ArrowDownRight aria-hidden className="size-4" />}
                  <span className="sr-only">{l.direction} </span>
                  {data.direction}
                </span>
              )}
              {data.setupType && (
                <span className="text-xs text-fg-2">
                  {l.rule}: {lt.types[data.setupType]}
                </span>
              )}
              {status !== "NO_TRADE" && (
                <span className="num text-xs text-fg-2" title={lt.scoreHint}>
                  {lt.score} {data.setupScore}/100
                </span>
              )}
              {status === "ENTER_NOW" && (
                <span className="flex items-center gap-1 text-xs text-info" title={lt.lockedHint}>
                  <Lock aria-hidden className="size-3" />
                  {lt.locked}
                </span>
              )}
            </div>
            <p className="text-xs text-fg-3">{l.statusHint[status]}</p>

            {status === "NO_TRADE" && (
              <p className="text-sm text-fg-2">{data.noTradeKind ? l.noTrade[data.noTradeKind] : data.noTradeReason}</p>
            )}

            {full?.whenToEnter && (
              <div className="rounded-md border border-line-strong bg-raised px-3 py-2">
                <p className="text-xs font-semibold text-fg">{l.whenTitle}</p>
                <p className="mt-0.5 text-sm text-fg-2">{l.when(full.whenToEnter)}</p>
              </div>
            )}

            {levels.length > 0 && (
              <>
                <dl className="grid grid-cols-2 gap-px bg-line text-xs sm:grid-cols-3 lg:grid-cols-6">
                  {levels.map((v) => (
                    <div key={v.key} className="flex items-center justify-between gap-2 bg-panel px-2.5 py-2">
                      <div className="min-w-0">
                        <dt className="truncate text-fg-3">{v.label}</dt>
                        <dd className={cn("num font-semibold", v.cls)}>{fmtLevel(v.value)}</dd>
                      </div>
                      <CopyButton label={l.copy(v.label)} done={copied === v.key} failed={copied === `fail:${v.key}`} onClick={() => copy(v.key, v.value.toFixed(2))} />
                    </div>
                  ))}
                  {full!.rewardToRisk !== null && (
                    <div className="bg-panel px-2.5 py-2">
                      <dt className="text-fg-3">{lt.rr}</dt>
                      <dd className="num font-semibold text-fg">1 : {full!.rewardToRisk.toFixed(2)}</dd>
                    </div>
                  )}
                  {status === "UPCOMING_SETUP" && full!.triggerPrice !== null && (
                    <div className="bg-panel px-2.5 py-2">
                      <dt className="text-fg-3">{l.trigger}</dt>
                      <dd className="num font-semibold text-fg">{fmtLevel(full!.triggerPrice)}</dd>
                    </div>
                  )}
                </dl>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => copy("all", mt5Text)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-line-strong px-3 text-xs font-semibold text-fg transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    {copied === "all" ? <Check aria-hidden className="size-3.5 text-bull" /> : <Copy aria-hidden className="size-3.5" />}
                    {copied === "all" ? l.copied : l.copyAll}
                  </button>
                  {copied?.startsWith("fail:") && <span role="alert" className="text-xs text-bear">{l.copyFailed}</span>}
                  {status === "UPCOMING_SETUP" && <p className="min-w-0 flex-1 text-xs text-fg-3">{l.projected}</p>}
                </div>
                {status === "UPCOMING_SETUP" && full!.entryZone && (
                  <p className="num text-xs text-fg-3">
                    {l.zone}: {fmtLevel(full!.entryZone.low)} – {fmtLevel(full!.entryZone.high)}
                  </p>
                )}
              </>
            )}

            {!full && status !== "NO_TRADE" && <p className="text-xs text-fg-3">{l.freeLevels}</p>}

            {full && full.watchLevels.length > 0 && status === "NO_TRADE" && (
              <div>
                <p className="text-xs font-semibold text-fg-2">{l.watching}</p>
                <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2">
                  {full.watchLevels.map((w) => (
                    <li key={`${w.tf}-${w.edge}`} className="num">
                      {l.watch(w.tf, w.edge, w.bars)}: <span className={w.edge === "high" ? "text-bull" : "text-bear"}>{fmtLevel(w.price)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {full && full.reasoning.length > 0 && (
              <details className="text-xs text-fg-2">
                <summary className="cursor-pointer py-1 font-semibold text-fg-2">{l.reasoning}</summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {full.reasoning.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </details>
            )}

            <div>
              <p className="mb-1 text-xs text-fg-3">{l.perTf}</p>
              <div role="group" aria-label={l.perTf} className="grid grid-cols-4 gap-px bg-line sm:grid-cols-8">
                {data.perTimeframe.map((r) => (
                  <button
                    key={r.tf}
                    type="button"
                    onClick={() => onSelectTf(r.tf)}
                    aria-label={`${lt.pick(r.tf)}: ${l.status[r.state]}${r.direction ? ` ${r.direction}` : ""}`}
                    className="flex min-h-[44px] flex-col items-start gap-0.5 bg-panel px-2 py-1.5 text-left transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <span className="num text-xs font-semibold text-fg">{r.tf}</span>
                    <span className={cn("text-[11px] font-semibold", r.state === "ENTER_NOW" ? "text-bull" : r.state === "UPCOMING_SETUP" ? "text-info" : "text-fg-3")}>
                      {l.status[r.state]}
                    </span>
                    {r.direction && r.state !== "NO_TRADE" && <span className="num text-[11px] text-fg-3">{r.direction} · {r.setupScore}</span>}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}

function CopyButton({ label, done, failed, onClick }: { label: string; done: boolean; failed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-raised hover:text-fg focus-visible:outline-2 focus-visible:outline-focus",
        failed && "text-bear",
      )}
    >
      {done ? <Check aria-hidden className="size-4 text-bull" /> : <Copy aria-hidden className="size-4" />}
    </button>
  );
}
