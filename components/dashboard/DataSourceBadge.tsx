"use client";

/**
 * Where the prices come from, at a glance: green "LIVE MT5 SPOT" with symbol, spread and tick age, or an
 * amber "YAHOO GC=F (FUTURES FALLBACK)" so delayed futures are never mistaken for live spot. Colour is
 * never the only cue: each state has its own icon and text. One atomic status message (role="status").
 */
import { Radio, TriangleAlert } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import { describeDataSource, type DataSourceInfo } from "@/lib/data-source";

export function DataSourceBadge({ dataSource, className }: { dataSource: DataSourceInfo; className?: string }) {
  const { t } = useI18n();
  const d = t.dataSource;
  const v = describeDataSource(dataSource);
  const live = v.tone === "live";
  const Icon = live ? Radio : TriangleAlert;
  const parts = [
    v.symbol,
    v.spread !== null ? `${d.spread} ${v.spread.toFixed(2)}` : null,
    v.tickAgeMs !== null ? `${d.tickAge(Math.round(v.tickAgeMs))}${v.stale ? ` · ${d.stale}` : ""}` : null,
  ].filter(Boolean);
  return (
    <p
      role="status"
      aria-atomic="true"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 border px-3 py-2 text-xs",
        live ? "border-bull/40 bg-bull/10 text-bull" : "border-risk/40 bg-risk/10 text-risk",
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <strong className="num font-semibold tracking-wide">{v.label}</strong>
      <span className={cn("num", live ? "text-fg-2" : "text-fg")}>{parts.join(" · ")}</span>
      {!live && <span className="text-fg-2">{d.delayedNote}</span>}
    </p>
  );
}
