"use client";

/**
 * Scalp / Day trade / Swing. A full-width strip under the ticker: the mode
 * changes every level on the dashboard (zone, stop, targets, which news
 * counts), so it sits above all of them. The verdict itself is shared.
 */
import { CalendarRange, LoaderCircle, Sun, Timer, type LucideIcon } from "lucide-react";
import { useRef } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { cn } from "@/lib/cn";
import { TRADING_MODES, type TradingMode } from "@/lib/signal/modes";

const ICON: Record<TradingMode, LucideIcon> = { scalp: Timer, day: Sun, swing: CalendarRange };

interface ModeSwitcherProps {
  mode: TradingMode;
  onChange: (mode: TradingMode) => void;
  /** The levels on screen are still the previous mode's. */
  updating?: boolean;
  className?: string;
}

export function ModeSwitcher({ mode, onChange, updating = false, className }: ModeSwitcherProps) {
  const { t } = useI18n();
  const m = t.mode;
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Radio-group keyboard pattern: arrows move and select, focus follows.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TRADING_MODES[(TRADING_MODES.indexOf(mode) + step + TRADING_MODES.length) % TRADING_MODES.length];
    onChange(next);
    refs.current[next]?.focus();
  };

  return (
    <section id="trading-settings" aria-label={m.label} className={cn("col-span-full flex flex-wrap items-center gap-x-5 gap-y-2.5 bg-frame px-4 py-3 sm:px-5", className)}>
      <span className="flex items-center gap-1.5 text-xs font-medium text-fg-2">
        {m.label}
        <InfoTip term={m.label}>{m.explain}</InfoTip>
      </span>

      <div role="radiogroup" aria-label={m.label} onKeyDown={onKeyDown} className="grid w-full grid-cols-3 gap-1 rounded-lg bg-raised p-1 sm:w-auto">
        {TRADING_MODES.map((key) => {
          const Icon = ICON[key];
          const active = key === mode;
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
              title={m.tip[key]}
              onClick={() => onChange(key)}
              className={cn(
                "flex min-h-10 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-semibold whitespace-nowrap transition-colors sm:min-h-8 sm:px-4",
                active ? "bg-line-strong text-fg shadow-sm shadow-black/30" : "text-fg-3 hover:text-fg-2",
              )}
            >
              <Icon aria-hidden className={cn("size-4", active ? "text-fg" : "text-fg-3")} />
              {m.name[key]}
            </button>
          );
        })}
      </div>

      <p className="flex min-w-0 flex-1 basis-64 items-center gap-2 text-xs text-fg-3" aria-live="polite">
        {updating ? (
          <>
            <LoaderCircle aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" />
            {m.updating}
          </>
        ) : (
          <>
            {m.blurb[mode]}
            <InfoTip term={m.name[mode]}>{m.tip[mode]}</InfoTip>
          </>
        )}
      </p>
    </section>
  );
}
