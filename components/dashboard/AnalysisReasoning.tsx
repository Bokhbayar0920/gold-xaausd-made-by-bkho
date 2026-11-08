"use client";

import { Brain, Languages, Lock } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import type { SignalResponse } from "@/lib/market-api";
import type { Reasoning } from "@/lib/types";

/**
 * The "proof": the engine's argument for the call, written from the same numbers
 * it scored. The per-input score bars now live in the technical and fundamental
 * panels and the direction gauge, so this keeps only the written reasoning.
 */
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


      <p className="mt-8 border-t border-line pt-4 text-xs text-fg-3">{r.disclaimer}</p>
    </Panel>
  );
}
