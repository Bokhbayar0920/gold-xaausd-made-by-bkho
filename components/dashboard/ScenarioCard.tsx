"use client";

import { ArrowDownRight, ArrowUpRight, ChevronRight, ShieldX, TrendingUp } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { MobileCollapse } from "@/components/ui/MobileCollapse";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtPrice, fmtR, fmtUsd } from "@/lib/format";
import type { ScenarioResult } from "@/lib/risk";
import { PositionBar } from "./PositionBar";
import { RiskBadge, RiskMeter, useRiskStyle } from "./RiskMeter";

interface ScenarioCardProps {
  side: "buy" | "sell";
  now: ScenarioResult;
  alternative: ScenarioResult & { label: string };
  oz: number;
  /** Shown under the position bar: the owner's manual Buy/Sell button. */
  action?: React.ReactNode;
  className?: string;
}

function Metric({
  label,
  tip,
  value,
  note,
  tone,
}: {
  label: string;
  tip?: React.ReactNode;
  value: string;
  note?: string;
  tone?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-xs text-fg-3">
        {label}
        {tip}
      </dt>
      <dd className={cn("num mt-1 text-lg leading-tight", tone ?? "text-fg")}>{value}</dd>
      {note && <dd className="mt-0.5 text-2xs text-fg-3">{note}</dd>}
    </div>
  );
}

/**
 * The two numbers a trader needs first, set large: what the trade pays at
 * its furthest target, and what it costs if the stop is hit.
 */
function ProfitLoss({ result, oz }: { result: ScenarioResult; oz: number }) {
  const { t } = useI18n();
  const s = t.scenario;
  return (
    <dl className="grid grid-cols-2 gap-3">
      <div className="rounded-lg border border-bull/30 bg-bull/10 px-4 py-3">
        <dt className="flex items-center gap-1.5 text-xs font-medium text-bull">
          <TrendingUp aria-hidden className="size-3.5" />
          {s.maxProfit}
          <InfoTip term={s.maxProfit}>{t.tip.maxProfit}</InfoTip>
        </dt>
        <dd className="num mt-1 text-2xl leading-none font-bold text-bull sm:text-3xl">
          +{fmtUsd(result.rewardPerOz[1] * oz)}
        </dd>
        <dd className="mt-1.5 text-2xs leading-snug text-fg-2">
          {s.maxProfitNote(fmtLevel(result.targets[1]), `+${fmtUsd(result.rewardPerOz[0] * oz)}`)}
        </dd>
      </div>
      <div className="rounded-lg border border-bear/30 bg-bear/10 px-4 py-3">
        <dt className="flex items-center gap-1.5 text-xs font-medium text-bear">
          <ShieldX aria-hidden className="size-3.5" />
          {s.maxLoss}
          <InfoTip term={s.maxLoss}>{t.tip.maxLoss}</InfoTip>
        </dt>
        <dd className="num mt-1 text-2xl leading-none font-bold text-bear sm:text-3xl">
          −{fmtUsd(result.riskPerOz * oz)}
        </dd>
        <dd className="mt-1.5 text-2xs leading-snug text-fg-2">{s.maxLossNote(fmtLevel(result.stop))}</dd>
      </div>
    </dl>
  );
}

/** "What if I buy now?" or "What if I sell now?", priced at the live market. */
export function ScenarioCard({ side, now, alternative, oz, action, className }: ScenarioCardProps) {
  const { t } = useI18n();
  const s = t.scenario;
  const riskStyle = useRiskStyle();
  const isBuy = side === "buy";
  const Arrow = isBuy ? ArrowUpRight : ArrowDownRight;

  return (
    <article className={cn("flex flex-col px-4 py-5 sm:px-5", className)} aria-labelledby={`${side}-now`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <h3 id={`${side}-now`} className="flex items-center gap-2 text-base font-semibold">
            <Arrow aria-hidden className={cn("size-5", isBuy ? "text-bull" : "text-bear")} strokeWidth={2.25} />
            {s.ifNow(isBuy)}
          </h3>
          <p className="mt-0.5 text-sm text-fg-2">
            {s.entryAt(isBuy)} <span className="num text-fg">{fmtPrice(now.entry)}</span> {s.livePrice}
          </p>
        </div>
        <span className="inline-flex items-center gap-1">
          <RiskBadge level={now.riskLevel} score={now.riskScore} />
          <InfoTip term={s.risk}>{t.tip.riskScore}</InfoTip>
        </span>
      </header>

      {!now.valid ? (
        <p className="mt-6 text-sm text-fg-2">{s.noPosition}</p>
      ) : (
        <>
          <div className="mt-5">
            <ProfitLoss result={now} oz={oz} />
          </div>

          <div className="mt-6">
            <PositionBar result={now} oz={oz} />
          </div>

          {action}

          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 xl:grid-cols-3">
            <Metric
              label={s.winProbability}
              tip={<InfoTip term={s.winProbability}>{t.tip.winProbability}</InfoTip>}
              value={`${Math.round(now.winProbability * 100)}%`}
              note={s.winNote(Math.round(now.baselineProbability * 100))}
            />
            <Metric
              label={s.rewardToRisk}
              tip={<InfoTip term={s.rewardToRisk}>{t.tip.rewardToRisk}</InfoTip>}
              value={`${now.rr[0].toFixed(2)} : 1`}
              note={s.rrNote(now.rr[1].toFixed(2))}
            />
            <Metric
              label={s.expectedValue}
              tip={<InfoTip term={s.expectedValue}>{t.tip.expectedValue}</InfoTip>}
              value={fmtR(now.expectedR)}
              note={s.evNote}
              tone={now.expectedR >= 0 ? "text-bull" : "text-bear"}
            />
            <Metric
              label={s.typicalDrawdown}
              value={`−${fmtUsd(now.typicalAdverseMove * oz)}`}
              note={s.typicalNote}
            />
            <Metric
              label={s.noStopLoss}
              value={`−${fmtUsd(now.noStopLossPerOz * oz)}`}
              note={s.noStopNote(s.levelLabel(now.noStopLabel), fmtLevel(now.noStopLevel))}
            />
          </dl>

          <div className="mt-6">
            <RiskMeter score={now.riskScore} level={now.riskLevel} />
          </div>

          {/* Score breakdown, so the meter is never a black box */}
          <details className="group mt-4">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-xs text-fg-2 hover:text-fg [&::-webkit-details-marker]:hidden">
              <ChevronRight
                aria-hidden
                className="size-3.5 transition-transform group-open:rotate-90 motion-reduce:transition-none"
              />
              {s.scoreBreakdown}
            </summary>
            <ul className="mt-3 space-y-2.5">
              {now.factors.map((f) => (
                <li key={f.label} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-xs">
                  <span className="text-fg-2">{s.factor(f.label)}</span>
                  <span className="num text-fg-3">
                    {f.points.toFixed(0)}/{f.max}
                  </span>
                  <span className="col-span-2 h-1 rounded-full bg-line">
                    <span
                      className="block h-full rounded-full bg-fg-2"
                      style={{ width: `${(f.points / f.max) * 100}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}

      {/* The better-priced version of the same idea */}
      <MobileCollapse label={s.compareToggle} className="mt-auto pt-6">
        <table className="w-full rounded-md text-sm">
          <caption className="pb-2 text-left text-xs text-fg-2">
            {s.compareCaption} <span className="text-fg">{s.betterEntry(isBuy)}</span> {s.at}{" "}
            <span className="num text-fg">{fmtPrice(alternative.entry)}</span>
          </caption>
          <thead>
            <tr className="text-2xs text-fg-3">
              <th scope="col" className="pb-1.5 text-left font-normal">
                <span className="sr-only">{s.metric}</span>
              </th>
              <th scope="col" className="pb-1.5 text-right font-normal">{s.now}</th>
              <th scope="col" className="pb-1.5 text-right font-normal">{s.better}</th>
            </tr>
          </thead>
          <tbody className="text-fg">
            <tr className="border-t border-line">
              <th scope="row" className="py-1.5 text-left text-xs font-normal text-fg-2">{s.winProbability}</th>
              <td className="num py-1.5 text-right">{Math.round(now.winProbability * 100)}%</td>
              <td className="num py-1.5 text-right">{Math.round(alternative.winProbability * 100)}%</td>
            </tr>
            <tr className="border-t border-line">
              <th scope="row" className="py-1.5 text-left text-xs font-normal text-fg-2">{s.rewardToRisk}</th>
              <td className="num py-1.5 text-right">{now.rr[0].toFixed(2)}</td>
              <td className="num py-1.5 text-right">{alternative.rr[0].toFixed(2)}</td>
            </tr>
            <tr className="border-t border-line">
              <th scope="row" className="py-1.5 text-left text-xs font-normal text-fg-2">{s.maxProfit}</th>
              <td className="num py-1.5 text-right text-bull">+{fmtUsd(now.rewardPerOz[1] * oz)}</td>
              <td className="num py-1.5 text-right text-bull">+{fmtUsd(alternative.rewardPerOz[1] * oz)}</td>
            </tr>
            <tr className="border-t border-line">
              <th scope="row" className="py-1.5 text-left text-xs font-normal text-fg-2">{s.maxLoss}</th>
              <td className="num py-1.5 text-right text-bear">−{fmtUsd(now.riskPerOz * oz)}</td>
              <td className="num py-1.5 text-right text-bear">−{fmtUsd(alternative.riskPerOz * oz)}</td>
            </tr>
            <tr className="border-t border-line">
              <th scope="row" className="py-1.5 text-left text-xs font-normal text-fg-2">{s.risk}</th>
              <td className={cn("py-1.5 text-right text-xs font-medium", riskStyle(now.riskLevel).text)}>
                {riskStyle(now.riskLevel).label}
              </td>
              <td className={cn("py-1.5 text-right text-xs font-medium", riskStyle(alternative.riskLevel).text)}>
                {riskStyle(alternative.riskLevel).label}
              </td>
            </tr>
          </tbody>
        </table>
      </MobileCollapse>
    </article>
  );
}
