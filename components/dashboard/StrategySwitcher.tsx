"use client";

/**
 * Multi-Strategy / Strict Trend (Mode A) / Active / Range-bound (Mode B). A full-width strip under
 * the mode switcher: it picks which setup engine the verdict, the active trade and the
 * pending setups come from (lib/signal/strategy.ts). Same radio-group behavior as
 * ModeSwitcher. In range mode a note says what changes: more setups, less selective, the
 * confidence is a checklist score, and no alerts.
 */
import { Layers, LoaderCircle, MoveHorizontal, TrendingUp, TriangleAlert, type LucideIcon } from "lucide-react";
import { useRef } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { cn } from "@/lib/cn";
import { STRATEGIES, type Strategy } from "@/lib/signal/strategy";

const ICON: Record<Strategy, LucideIcon> = { multi: Layers, trend: TrendingUp, range: MoveHorizontal };

interface StrategySwitcherProps {
  strategy: Strategy;
  onChange: (strategy: Strategy) => void;
  /** The setups on screen are still the previous strategy's. */
  updating?: boolean;
  /** The server's primary engine's view ("multi" or "trend"): tagged "Primary". */
  primary?: Strategy;
  className?: string;
}

export function StrategySwitcher({ strategy, onChange, updating = false, primary = "trend", className }: StrategySwitcherProps) {
  const { t } = useI18n();
  const s = t.strategy;
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = STRATEGIES[(STRATEGIES.indexOf(strategy) + step + STRATEGIES.length) % STRATEGIES.length];
    onChange(next);
    refs.current[next]?.focus();
  };

  return (
    <section aria-label={s.label} className={cn("col-span-full flex flex-wrap items-center gap-x-5 gap-y-2.5 bg-frame px-4 py-3 sm:px-5", className)}>
      <span className="flex items-center gap-1.5 text-xs font-medium text-fg-2">
        {s.label}
        <InfoTip term={s.label}>{s.explain}</InfoTip>
      </span>

      <div role="radiogroup" aria-label={s.label} onKeyDown={onKeyDown} className="grid w-full grid-cols-3 gap-1 rounded-lg bg-raised p-1 sm:w-auto">
        {STRATEGIES.map((key) => {
          const Icon = ICON[key];
          const active = key === strategy;
          return (
            <button
              key={key}
              ref={(el) => {
                refs.current[key] = el;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              title={s.tip[key]}
              onClick={() => onChange(key)}
              className={cn(
                "flex min-h-10 flex-wrap items-center justify-center gap-x-1.5 rounded-md px-2 text-sm font-semibold whitespace-nowrap transition-colors sm:min-h-8 sm:px-4",
                active
                  ? key === "range"
                    ? "bg-risk/20 text-risk shadow-sm shadow-black/30"
                    : "bg-line-strong text-fg shadow-sm shadow-black/30"
                  : "text-fg-3 hover:text-fg-2",
              )}
            >
              <Icon aria-hidden className="size-4" />
              {s.name[key]}
              {key === primary && <span className="rounded bg-bull/15 px-1 text-2xs font-semibold text-bull">{s.primaryTag}</span>}
            </button>
          );
        })}
      </div>

      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-xs text-fg-3" aria-live="polite">
        {updating ? (
          <>
            <LoaderCircle aria-hidden className="mt-px size-3.5 shrink-0 motion-safe:animate-spin" />
            {t.mode.updating}
          </>
        ) : strategy === "range" ? (
          <>
            <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-risk" />
            <span>{s.rangeNote}</span>
          </>
        ) : strategy === "multi" ? (
          <span>{s.multiNote(primary === "multi")}</span>
        ) : (
          s.tip.trend
        )}
      </p>
    </section>
  );
}
