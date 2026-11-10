"use client";

/**
 * Building blocks shared by ActiveTrades and PendingSetups: the card frame, the
 * Long/Short badge, the level grid, the stop-to-target progress track and a
 * per-second countdown. Presentational only; the panels decide what goes in.
 */
import { ArrowDownRight, ArrowUpRight, Gauge } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { useNow } from "@/hooks/useNow";
import { cn } from "@/lib/cn";
import type { Confidence } from "@/lib/signal/setups/types";

export type TradeSide = "long" | "short";

export function SideBadge({ side, className }: { side: TradeSide; className?: string }) {
  const { t } = useI18n();
  const long = side === "long";
  const Icon = long ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold",
        long ? "bg-bull/15 text-bull" : "bg-bear/15 text-bear",
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {long ? t.trades.long : t.trades.short}
    </span>
  );
}

/** One trade or setup. The left edge carries the side's color. */
export function TradeCard({ side, children, className, label }: { side: TradeSide; children: React.ReactNode; className?: string; label?: string }) {
  return (
    <li
      aria-label={label}
      className={cn(
        "relative overflow-hidden rounded-xl border border-line bg-raised/40 p-3.5 sm:p-4",
        "before:absolute before:inset-y-0 before:left-0 before:w-1",
        side === "long" ? "before:bg-bull/70" : "before:bg-bear/70",
        className,
      )}
    >
      {children}
    </li>
  );
}

/** Labelled numbers in a responsive grid: 2 columns on phones, `cols` from `sm` up. */
export function LevelGrid({
  items,
  cols = 4,
  className,
}: {
  items: { label: React.ReactNode; value: string; tone?: string; strong?: boolean }[];
  cols?: 2 | 3 | 4;
  className?: string;
}) {
  return (
    <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-2.5", cols === 3 ? "sm:grid-cols-3" : cols === 4 ? "sm:grid-cols-4" : "", className)}>
      {items.map((it, k) => (
        <div key={k} className="min-w-0">
          <dt className="text-2xs text-fg-3">{it.label}</dt>
          <dd className={cn("num mt-0.5 truncate", it.strong ? "text-base font-semibold" : "text-sm", it.tone ?? "text-fg")}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Stop loss on the left, take profit on the right, entry in between; the dot is
 * the current price. Same orientation for longs and shorts: left is always the loss.
 */
export function ProgressTrack({
  side,
  entry,
  stop,
  target,
  price,
  label,
}: {
  side: TradeSide;
  entry: number;
  stop: number;
  target: number;
  price: number;
  label: string;
}) {
  const dir = side === "long" ? 1 : -1;
  const span = dir * (target - stop);
  if (!(span > 0)) return null;
  const at = (v: number) => Math.min(1, Math.max(0, (dir * (v - stop)) / span)) * 100;
  const e = at(entry);
  const p = at(price);
  return (
    <div className="relative mt-3 h-2 rounded-full bg-raised" role="img" aria-label={label}>
      <div className="absolute inset-y-0 left-0 rounded-l-full bg-bear/30" style={{ width: `${e}%` }} />
      <div className="absolute inset-y-0 right-0 rounded-r-full bg-bull/30" style={{ width: `${100 - e}%` }} />
      <div className="absolute inset-y-[-3px] w-px bg-fg-3" style={{ left: `${e}%` }} />
      <div
        className={cn(
          "absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel transition-[left] duration-150 motion-reduce:transition-none",
          p >= e ? "bg-bull" : "bg-bear",
        )}
        style={{ left: `${p}%` }}
      />
    </div>
  );
}

/** "12:34" or "1:02:03" until `iso`; re-renders only itself, once a second. */
export function Countdown({ iso, render }: { iso: string; render: (left: string) => React.ReactNode }) {
  const now = useNow(1000);
  if (now === null) return null;
  const ms = Math.max(0, Date.parse(iso) - now.getTime());
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const left = h > 0 ? `${h}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
  return <>{render(left)}</>;
}

/** Pulsing dot + "Live". */
export function LiveDot({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-2xs text-fg-3">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full rounded-full bg-bull/60 motion-safe:animate-ping" />
        <span className="relative inline-flex size-2 rounded-full bg-bull" />
      </span>
      {label}
    </span>
  );
}

/**
 * Range engine's confidence: "Confidence 72/100" with the checklist behind it in a tip.
 * Always says it is a checklist score, not a win probability.
 */
export function ConfidenceBadge({ confidence, className }: { confidence: Confidence; className?: string }) {
  const { t } = useI18n();
  const r = t.range;
  const fmt = (key: Confidence["parts"][number]["key"], v: number) =>
    key === "room" || key === "width" ? v.toFixed(1) : key === "touches" ? String(v) : v.toFixed(0);
  const tone = confidence.score >= 75 ? "border-bull/40 bg-bull/10 text-bull" : "border-risk/40 bg-risk/10 text-risk";
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-2xs font-semibold", tone, className)}>
      <Gauge aria-hidden className="size-3" />
      <span className="num">
        {r.confidence} {confidence.score}/100
      </span>
      <InfoTip term={r.confidence}>
        <span className="block">{r.confidenceTip}</span>
        <span className="mt-1.5 block space-y-0.5">
          {confidence.parts.map((p) => (
            <span key={p.key} className="flex justify-between gap-3">
              <span>{r.part[p.key](fmt(p.key, p.value))}</span>
              <span className="num shrink-0">
                {p.points}/{p.max}
              </span>
            </span>
          ))}
        </span>
      </InfoTip>
    </span>
  );
}
