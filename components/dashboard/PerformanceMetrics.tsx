"use client";

/**
 * The owner's MT5 account results (GET /api/mt5/performance): win rate, max
 * drawdown, profit factor and trade count for XAUUSD closed deals. This is
 * the ACCOUNT; the signal track record (TrackRecordPanel) is separate.
 * Fetched on mount and when the period changes; not polled.
 */
import { Hash, LoaderCircle, Scale, Target, TrendingDown, TriangleAlert, type LucideIcon } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useTrading } from "@/components/trading/TradingProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtMoney } from "@/lib/format-money";
import type { PerformanceResponse } from "@/lib/mt5-api";

const PERIODS = [30, 90, 365] as const;
type Period = (typeof PERIODS)[number];

type Tone = "good" | "warn" | "bad" | "neutral";
const TONE: Record<Tone, string> = { good: "text-bull", warn: "text-risk", bad: "text-bear", neutral: "text-fg" };

/** Drawdown: red above 10%, amber above 5%. */
export const drawdownTone = (pct: number): Tone => (pct > 10 ? "bad" : pct > 5 ? "warn" : "neutral");
/** Profit factor: green from 1.5, amber 1–1.5, red below 1. */
export const profitFactorTone = (pf: number | null): Tone => (pf === null ? "neutral" : pf >= 1.5 ? "good" : pf >= 1 ? "warn" : "bad");

function Kpi({
  Icon,
  label,
  value,
  tone = "neutral",
  note,
  tip,
}: {
  Icon: LucideIcon;
  label: string;
  value: string;
  tone?: Tone;
  note?: string;
  tip?: { term: string; text: string };
}) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-frame p-3 sm:p-4">
      <p className="flex items-start gap-1.5 text-xs text-fg-3">
        <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0">{label}</span>
      </p>
      <p className={cn("num mt-2 flex items-center gap-1.5 text-xl leading-none sm:text-2xl", TONE[tone])}>
        {(tone === "bad" || tone === "warn") && <TriangleAlert aria-hidden className="size-4 shrink-0" />}
        {value}
        {tip && <InfoTip term={tip.term}>{tip.text}</InfoTip>}
      </p>
      {note && <p className="mt-1.5 text-2xs text-fg-3">{note}</p>}
    </div>
  );
}

type State = { status: "loading" } | { status: "error"; error: string } | { status: "ready"; data: PerformanceResponse };

/** Memoized: it takes only a class name, so desk polls never re-render it. */
export const PerformanceMetrics = memo(function PerformanceMetrics({ className }: { className?: string }) {
  const { t } = useI18n();
  const f = t.desk.perf;
  const { call } = useTrading();
  const [days, setDays] = useState<Period>(90);
  const [state, setState] = useState<State>({ status: "loading" });
  // Only the latest request may update the panel (a fast period switch can answer out of order).
  const seq = useRef(0);

  const load = useCallback(
    async (period: Period) => {
      const id = ++seq.current;
      setState((s) => (s.status === "ready" ? s : { status: "loading" }));
      const res = await call<PerformanceResponse>(`/api/mt5/performance?days=${period}`, { method: "GET" });
      if (id !== seq.current) return;
      setState("data" in res ? { status: "ready", data: res.data } : { status: "error", error: res.error });
    },
    [call],
  );

  useEffect(() => {
    void load(days);
  }, [days, load]);

  const busy = state.status === "loading" || (state.status === "ready" && state.data.days !== days);

  let body: React.ReactNode;
  if (state.status === "loading") {
    body = (
      <div aria-busy className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <p className="sr-only">{f.loading}</p>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} aria-hidden className="h-24 animate-pulse rounded-lg bg-raised motion-reduce:animate-none" />
        ))}
      </div>
    );
  } else if (state.status === "error") {
    body = (
      <div role="alert" className="text-sm text-risk">
        <p className="flex items-start gap-2">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {f.error}
            <span className="mt-1 block text-xs text-fg-3">{state.error}</span>
          </span>
        </p>
        <button type="button" onClick={() => void load(days)} className="mt-3 min-h-9 rounded-md border border-line-strong px-3 text-xs text-fg-2 hover:text-fg">
          {f.retry}
        </button>
      </div>
    );
  } else {
    const m = state.data;
    const decided = m.wins + m.losses;
    const noTrades = m.totalTrades === 0;
    body = (
      <div className={cn("grid grid-cols-2 gap-2 transition-opacity sm:gap-3 lg:grid-cols-4", busy && "opacity-60")}>
        <Kpi
          Icon={Target}
          label={f.winRate}
          value={m.winRate === null ? "—" : `${m.winRate.toFixed(1)}%`}
          note={decided ? f.winsLosses(m.wins, m.losses) : f.noDecided}
        />
        <Kpi
          Icon={TrendingDown}
          label={f.maxDrawdown}
          value={noTrades ? "—" : `${m.maxDrawdownPercent.toFixed(1)}%`}
          tone={noTrades ? "neutral" : drawdownTone(m.maxDrawdownPercent)}
          note={f.ddNote}
        />
        <Kpi
          Icon={Scale}
          label={f.profitFactor}
          value={m.profitFactor === null ? "—" : m.profitFactor.toFixed(2)}
          tone={profitFactorTone(m.profitFactor)}
          note={noTrades ? f.noDecided : f.pfNote(fmtMoney(m.grossProfit, m.currency), fmtMoney(m.grossLoss, m.currency))}
          tip={m.profitFactor === null && !noTrades ? { term: f.profitFactor, text: f.pfNone } : undefined}
        />
        <Kpi
          Icon={Hash}
          label={f.totalTrades}
          value={String(m.totalTrades)}
          note={noTrades ? f.noDecided : f.net(fmtMoney(m.netProfit, m.currency, true))}
        />
      </div>
    );
  }

  return (
    <Panel
      id="account-performance"
      title={
        <span className="inline-flex items-center gap-2">
          {f.title}
          {busy && state.status === "ready" && <LoaderCircle aria-hidden className="size-3.5 text-fg-3 motion-safe:animate-spin" />}
        </span>
      }
      meta={
        <div role="group" aria-label={f.period} className="flex rounded-md border border-line p-0.5">
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={days === p}
              onClick={() => setDays(p)}
              className={cn(
                "num min-h-8 rounded px-2.5 text-xs sm:min-h-7",
                days === p ? "bg-raised text-fg" : "text-fg-3 hover:text-fg",
              )}
            >
              {f.days(p)}
            </button>
          ))}
        </div>
      }
      className={className}
    >
      <p className="-mt-1 mb-3 text-xs text-fg-3">
        {f.subtitle(days)} · <span className="text-fg-3">{f.vsTrack}</span>
      </p>
      {state.status === "ready" && state.data.approximate && (
        <p className="mb-3 flex items-start gap-1.5 text-2xs text-risk">
          <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
          {f.approximate}
        </p>
      )}
      {body}
    </Panel>
  );
});
