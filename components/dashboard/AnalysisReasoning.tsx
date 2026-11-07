"use client";

import { Brain, Languages, Lock } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtSigned } from "@/lib/format";
import type { SignalResponse } from "@/lib/market-api";
import type { Reasoning, Recommendation } from "@/lib/types";

const VERDICT = (total: number, lean: number, strong: number): Recommendation =>
  total >= strong ? "strong_buy" : total >= lean ? "buy" : total <= -strong ? "strong_sell" : total <= -lean ? "sell" : "hold";

/**
 * Each input's score as a diverging bar around zero: right and green for
 * bullish, left and red for bearish. The signed number carries the
 * direction too, so it never rests on color alone.
 */
function ScoreBreakdown({ score }: { score: SignalResponse["score"] }) {
  const { t } = useI18n();
  const r = t.reasoning;
  const { total, components, thresholds } = score;
  return (
    <section aria-labelledby="score-breakdown" className="mt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id="score-breakdown" className="text-sm font-semibold text-fg">
          {r.breakdownTitle}
        </h3>
        <p className="text-xs text-fg-3">
          {r.breakdown(
            fmtSigned(total, 2),
            t.rec[VERDICT(total, thresholds.lean, thresholds.strong)],
            thresholds.lean.toFixed(2),
            thresholds.strong.toFixed(2),
          )}
        </p>
      </div>
      <table className="mt-3 w-full text-xs">
        <caption className="sr-only">{r.breakdownCaption}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Input</th>
            <th scope="col">Reading</th>
            <th scope="col">Weight</th>
            <th scope="col">Score</th>
          </tr>
        </thead>
        <tbody>
          {components.map((c) => (
            <tr key={c.id} className="border-t border-line">
              <th scope="row" className="w-36 py-2 pr-3 text-left font-normal text-fg-2">
                {r.component(c.label)}
                <span className="ml-1.5 text-fg-3">{c.group === "fundamental" ? r.macroTag : ""}</span>
              </th>
              <td className="num hidden w-32 py-2 pr-3 text-fg-3 sm:table-cell">{c.reading}</td>
              <td className="num w-10 py-2 pr-3 text-right text-fg-3">×{c.weight}</td>
              <td className="py-2">
                {c.available ? (
                  <div className="flex items-center gap-3">
                    <div className="relative h-2 flex-1" aria-hidden>
                      <div className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
                      <div
                        className={cn("absolute inset-y-0 rounded-[2px]", c.score >= 0 ? "bg-bull/70" : "bg-bear/70")}
                        style={
                          c.score >= 0
                            ? { left: "50%", width: `${c.score * 50}%` }
                            : { right: "50%", width: `${-c.score * 50}%` }
                        }
                      />
                    </div>
                    <span className="num w-12 text-right text-fg">{fmtSigned(c.score, 2)}</span>
                  </div>
                ) : (
                  <span className="text-fg-3">{r.noData}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The "proof": the engine's argument for the call, written from the same numbers it scored. */
export function AnalysisReasoning({
  reasoning,
  score,
  locked = false,
  className,
}: {
  reasoning: Reasoning;
  score: SignalResponse["score"];
  /** Signed out: the level-bearing section was removed on the server; show where it would be. */
  locked?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const r = t.reasoning;
  return (
    <Panel
      id="reasoning"
      title={r.title}
      collapsible
      className={className}
      meta={
        <span className="inline-flex items-center gap-1.5">
          <Brain aria-hidden className="size-3.5" />
          {r.meta(reasoning.model, reasoning.inputsUsed, score.components.length)}
        </span>
      }
    >
      {r.englishNote && (
        <p className="mb-3 flex items-center gap-1.5 text-xs text-fg-3">
          <Languages aria-hidden className="size-3.5" />
          {r.englishNote}
        </p>
      )}
      <p lang="en" className="max-w-[62ch] text-lg leading-snug font-medium text-fg">
        {reasoning.summary}
      </p>

      <div className="mt-6 grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-4">
        {reasoning.sections.map((s) => (
          <section key={s.title}>
            <h3 className="text-sm font-semibold text-fg">{r.section(s.title)}</h3>
            <p lang="en" className="mt-2 text-sm leading-relaxed text-fg-2">
              {s.body}
            </p>
          </section>
        ))}
        {locked && (
          <section className="rounded-md border border-dashed border-line-strong p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-fg">
              <Lock aria-hidden className="size-3.5 text-fg-3" />
              {r.lockedTitle}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-fg-3">{r.lockedBody}</p>
          </section>
        )}
        <section className="xl:border-l xl:border-line xl:pl-8">
          <h3 className="text-sm font-semibold text-fg">{r.flipTitle}</h3>
          <ul lang="en" className="mt-2 list-disc space-y-2 pl-4 text-sm leading-relaxed text-fg-2 marker:text-fg-3">
            {reasoning.flipConditions.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>
      </div>

      <ScoreBreakdown score={score} />

      <p className="mt-8 border-t border-line pt-4 text-xs text-fg-3">{r.disclaimer}</p>
    </Panel>
  );
}
