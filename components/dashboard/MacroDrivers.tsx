"use client";

import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  DollarSign,
  Globe,
  Landmark,
  Percent,
  Scale,
  type LucideIcon,
} from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import type { DisplayDriver, DriverSource } from "@/lib/macro";
import type { MacroDriver } from "@/lib/types";

const DRIVER_ICON: Record<MacroDriver["id"], LucideIcon> = {
  dxy: DollarSign,
  yields: Percent,
  fed: Landmark,
  flows: Activity,
  geo: Globe,
  event: CalendarClock,
};

const EFFECT = {
  supports: { Icon: ArrowUpRight, tone: "text-bull" },
  weighs: { Icon: ArrowDownRight, tone: "text-bear" },
  mixed: { Icon: Scale, tone: "text-fg-2" },
} as const;

const WEIGHT = { high: 3, medium: 2, low: 1 } as const;

function ImpactPips({ weight }: { weight: MacroDriver["weight"] }) {
  const { t } = useI18n();
  const n = WEIGHT[weight];
  return (
    <span className="inline-flex items-center gap-1.5 text-fg-3">
      <span aria-hidden className="flex items-end gap-px">
        {[1, 2, 3].map((i) => (
          <span key={i} className={cn("w-[3px] rounded-[1px]", i <= n ? "bg-fg-2" : "bg-line")} style={{ height: 4 + i * 2 }} />
        ))}
      </span>
      {t.macro.impact[weight]}
    </span>
  );
}

/** Where a row's numbers come from. */
function SourceTag({ source, asOf }: { source: DriverSource; asOf?: string }) {
  const { t } = useI18n();
  if (source === "live") {
    const when = asOf
      ? `${new Date(asOf).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          timeZone: "UTC",
        })} UTC`
      : null;
    return (
      <span className="text-fg-2">
        {t.macro.sourceLive}
        {when && <span className="text-fg-3">, {when}</span>}
      </span>
    );
  }
  if (source === "calendar") return <span className="text-fg-3">{t.macro.sourceCalendar}</span>;
  return <span className="text-risk">{t.macro.unavailable}</span>;
}

/** Macro drivers from the signal, with a net read across the live series. */
export function MacroDrivers({ drivers, className }: { drivers: DisplayDriver[]; className?: string }) {
  const { t } = useI18n();
  // Only live market series have a direction; calendar events can move gold either way.
  const counted = drivers.filter((d) => d.source === "live");
  const net = counted.reduce(
    (sum, d) => sum + (d.effect === "supports" ? 1 : d.effect === "weighs" ? -1 : 0) * WEIGHT[d.weight],
    0,
  );
  const netLabel = net > 2 ? t.macro.net.supports : net < -2 ? t.macro.net.weighs : t.macro.net.balanced;
  const liveCount = drivers.filter((d) => d.source === "live").length;

  return (
    <Panel
      id="macro"
      title={t.macro.title}
      collapsible
      meta={
        <>
          <span>{t.macro.liveCount(liveCount, drivers.length)}</span>
          <span>{netLabel}</span>
        </>
      }
      className={className}
    >
      <ul className="divide-y divide-line border-t border-line">
        {drivers.map((d) => {
          const Icon = DRIVER_ICON[d.id];
          const effect = EFFECT[d.effect];
          const hasValue = d.source !== "unavailable";
          return (
            <li key={d.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 py-3.5">
              <Icon aria-hidden className="mt-0.5 size-4 text-fg-3" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-fg">
                  {d.id === "event" ? t.eventName(d.name) : (t.macro.name[d.id] ?? d.name)}
                </p>
                <p
                  className={cn(
                    "mt-1 max-w-[60ch] text-xs leading-relaxed",
                    d.source === "unavailable" ? "text-risk" : "text-fg-2",
                  )}
                >
                  {d.detail}
                </p>
                <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs">
                  {hasValue && (
                    <span className={cn("inline-flex items-center gap-1 font-medium", effect.tone)}>
                      <effect.Icon aria-hidden className="size-3.5" />
                      {t.macro.effect[d.effect]}
                    </span>
                  )}
                  <ImpactPips weight={d.weight} />
                  <SourceTag source={d.source} asOf={d.asOf} />
                </p>
              </div>
              <div className="text-right">
                <p className="num text-sm text-fg">{d.value}</p>
                <p className="num mt-0.5 text-2xs text-fg-3">{d.change}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
