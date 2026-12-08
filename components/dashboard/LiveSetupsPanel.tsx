"use client";

/**
 * The live engine (lib/signal/live) on the dashboard: an 8-timeframe matrix (direction, setup type and
 * Setup Score per chart; click one to show it on the chart) and the selected chart's card: the locked
 * Entry / SL / TP / Invalidation with R:R and the higher-chart bias, or exactly why it waits.
 * "Setup Score" is a checklist score, not a win rate (docs/STRATEGY_RULES.md). No backtest views here.
 */
import { ArrowDownRight, ArrowUpRight, Lock, Minus } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { CHART_TIMEFRAMES, type ChartTimeframe } from "@/lib/candles";
import { fmtLevel, fmtUtcTime } from "@/lib/format";
import type { LiveSetup } from "@/lib/signal/live/types";
import { SetupWhy } from "./SetupWhy";

/** A full answer, or the signed-out / Free preview (no levels). */
export type LiveRow = Pick<LiveSetup, "tf" | "direction" | "confidence" | "setupType" | "mtfAlignment" | "id" | "triggeredAt"> &
  Partial<Pick<LiveSetup, "entry" | "stopLoss" | "takeProfit" | "rewardToRisk" | "invalidationLevel" | "reasoning" | "explain">>;

interface Props {
  setups: LiveRow[];
  selected: ChartTimeframe;
  onSelect: (tf: ChartTimeframe) => void;
  /** Levels are withheld on the server for this tier. */
  levelsHidden: boolean;
  /** Real-time MT5 data is unavailable (the delayed backup never produces setups). */
  backup: boolean;
  className?: string;
}

const tone = (d: LiveRow["direction"]) => (d === "BUY" ? "text-bull" : d === "SELL" ? "text-bear" : "text-fg-3");
const Arrow = ({ d }: { d: LiveRow["direction"] }) =>
  d === "BUY" ? <ArrowUpRight aria-hidden className="size-3.5" /> : d === "SELL" ? <ArrowDownRight aria-hidden className="size-3.5" /> : <Minus aria-hidden className="size-3.5" />;

export function LiveSetupsPanel({ setups, selected, onSelect, levelsHidden, backup, className }: Props) {
  const { t } = useI18n();
  const l = t.liveSetups;
  const byTf = new Map(setups.map((s) => [s.tf, s]));
  const cur = byTf.get(selected);
  const trade = cur && cur.direction !== "WAIT";

  return (
    <Panel id="live-setups" title={l.title} className={className}>
      <div className="space-y-4 px-4 pb-4 sm:px-5">
        <p role="note" className="text-xs leading-relaxed text-fg-3">{l.untested}</p>
        {backup && <p role="status" className="text-xs text-risk">{l.backup}</p>}

        <div role="group" aria-label={l.matrix} className="grid grid-cols-4 gap-px bg-line sm:grid-cols-8">
          {CHART_TIMEFRAMES.map((tf) => {
            const s = byTf.get(tf);
            const dir = s?.direction ?? "WAIT";
            const on = tf === selected;
            return (
              <button
                key={tf}
                type="button"
                aria-pressed={on}
                aria-label={`${l.pick(tf)}: ${dir}${s && dir !== "WAIT" ? `, ${l.score} ${s.confidence}` : ""}`}
                onClick={() => onSelect(tf)}
                className={cn(
                  "flex min-h-[44px] flex-col items-start gap-0.5 bg-panel px-2 py-1.5 text-left transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-focus",
                  on && "bg-raised ring-1 ring-inset ring-line-strong",
                )}
              >
                <span className="num text-xs font-semibold text-fg">{tf}</span>
                <span className={cn("num flex items-center gap-1 text-xs font-semibold", tone(dir))}>
                  <Arrow d={dir} />
                  {dir}
                </span>
                <span className="num text-[11px] text-fg-3">
                  {s && dir !== "WAIT" ? `${s.confidence}/100` : "–"}
                </span>
                {s?.setupType && dir !== "WAIT" && <span className="text-[10px] leading-tight text-fg-3">{l.types[s.setupType]}</span>}
              </button>
            );
          })}
        </div>

        {cur && (
          <div aria-live="polite" className="border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="num text-sm font-semibold text-fg">{cur.tf}</span>
              <span className={cn("num flex items-center gap-1 text-sm font-semibold", tone(cur.direction))}>
                <Arrow d={cur.direction} />
                {cur.direction}
              </span>
              {trade && cur.setupType && <span className="text-xs text-fg-2">{l.types[cur.setupType]}</span>}
              {trade && (
                <span className="flex items-center gap-1 text-xs text-info" title={l.lockedHint}>
                  <Lock aria-hidden className="size-3" />
                  {l.locked}
                  {cur.triggeredAt ? ` · ${fmtUtcTime(cur.triggeredAt)}` : ""}
                </span>
              )}
              {trade && (
                <span className="num text-xs text-fg-2" title={l.scoreHint}>
                  {l.score} {cur.confidence}/100
                </span>
              )}
            </div>

            {trade && !levelsHidden && cur.entry != null && cur.stopLoss != null && cur.takeProfit != null && (
              <dl className="mb-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-5">
                <Level label={l.entry} value={cur.entry} className="text-info" />
                <Level label={l.stopLoss} value={cur.stopLoss} className="text-bear" />
                <Level label={l.takeProfit} value={cur.takeProfit} className="text-bull" />
                {cur.invalidationLevel != null && <Level label={l.invalidation} value={cur.invalidationLevel} className="text-risk" hint={l.invalidationHint} />}
                {cur.rewardToRisk != null && (
                  <div>
                    <dt className="text-fg-3">{l.rr}</dt>
                    <dd className="num font-semibold text-fg">1 : {cur.rewardToRisk.toFixed(2)}</dd>
                  </div>
                )}
              </dl>
            )}
            {trade && levelsHidden && <p className="mb-2 text-xs text-fg-3">{l.freeLevels}</p>}

            <p className="mb-1 text-xs text-fg-3">
              {l.mtf} {cur.mtfAlignment.htf}: <span className="text-fg-2">{l.trend[cur.mtfAlignment.htfTrend]}</span>
              {cur.mtfAlignment.htfAdx !== null && <span className="num"> · {l.adx} {cur.mtfAlignment.htfAdx.toFixed(0)}</span>}
              {" · "}
              {l.structure} {l.trend[cur.mtfAlignment.htfStructure]}
              {trade && <span className={cur.mtfAlignment.aligned ? " text-bull" : " text-risk"}> · {cur.mtfAlignment.aligned ? l.aligned : l.against}</span>}
            </p>

            {trade && cur.explain ? (
              <SetupWhy row={cur} />
            ) : cur.reasoning && cur.reasoning.length > 0 ? (
              <div>
                {!trade && <p className="text-xs font-semibold text-fg-2">{l.why}</p>}
                <ul className="list-disc space-y-0.5 pl-4 text-xs text-fg-2">
                  {cur.reasoning.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </div>
            ) : !trade ? (
              <p className="text-xs text-fg-3">{l.none}</p>
            ) : null}
          </div>
        )}
      </div>
    </Panel>
  );
}

function Level({ label, value, className, hint }: { label: string; value: number; className?: string; hint?: string }) {
  return (
    <div title={hint}>
      <dt className="text-fg-3">{label}</dt>
      <dd className={cn("num font-semibold", className)}>{fmtLevel(value)}</dd>
    </div>
  );
}
