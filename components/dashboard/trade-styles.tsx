"use client";

/**
 * Trading styles on the dashboard (lib/signal/styles.ts): the badge on every setup card, and the
 * All / Scalp / Day trade / Swing filter of Active trades and Pending setups. Neutral colors: green,
 * red and amber keep their meanings (long, short, risk).
 */
import { CalendarRange, LayoutList, Sun, Timer, type LucideIcon } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import { TRADE_STYLES, type StyleFilter, type TradeStyle } from "@/lib/signal/styles";

/** Also the trading-mode switcher's icons: one picture per style everywhere. */
export const STYLE_ICON: Record<TradeStyle, LucideIcon> = { scalp: Timer, day: Sun, swing: CalendarRange };

export function StyleBadge({ style, className }: { style: TradeStyle; className?: string }) {
  const { t } = useI18n();
  const Icon = STYLE_ICON[style];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-raised px-1.5 py-0.5 text-2xs font-medium text-fg-2",
        className,
      )}
    >
      <Icon aria-hidden className="size-3" />
      {t.mode.name[style]}
    </span>
  );
}

/** All / Scalp / Day trade / Swing, each with how many it holds. */
export function StyleFilterBar({
  value,
  onChange,
  counts,
}: {
  value: StyleFilter;
  onChange: (next: StyleFilter) => void;
  counts: Record<StyleFilter, number>;
}) {
  const { t } = useI18n();
  const options: StyleFilter[] = ["all", ...TRADE_STYLES];
  return (
    // Phones: two by two, so every tab (and its count) is visible; wider: one row.
    <div role="group" aria-label={t.styles.label} className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-raised p-1 sm:flex sm:flex-wrap">
      {options.map((key) => {
        const Icon = key === "all" ? LayoutList : STYLE_ICON[key];
        const on = value === key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(key)}
            className={cn(
              "inline-flex min-h-9 min-w-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs transition-colors motion-reduce:transition-none sm:justify-start",
              on ? "bg-line-strong font-semibold text-fg" : "text-fg-3 hover:text-fg-2",
            )}
          >
            <Icon aria-hidden className="size-3.5" />
            {key === "all" ? t.styles.all : t.mode.name[key]}
            <span className={cn("num rounded px-1 text-2xs", on ? "bg-raised text-fg-2" : "text-fg-3")}>{counts[key]}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Counts per style for the filter bar: `all` is every item, an item without a style counts only there. */
export function styleCounts(styles: (TradeStyle | null)[]): Record<StyleFilter, number> {
  const counts: Record<StyleFilter, number> = { all: styles.length, scalp: 0, day: 0, swing: 0 };
  for (const s of styles) if (s) counts[s]++;
  return counts;
}
