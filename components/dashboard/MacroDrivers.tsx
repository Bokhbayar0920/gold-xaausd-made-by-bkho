"use client";

/**
 * The fundamental agent's share of the direction score, and what's coming:
 *   - one impact row per macro series: "Dollar Index +0.72% -> Bearish for gold",
 *     with a strength bar and the points it contributes out of 20;
 *   - a timeline of scheduled US releases over the next 7 days, with a live
 *     countdown, impact pips and the typical move. The release that is
 *     discounting the score right now is highlighted.
 */
import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarClock, ChevronRight, DollarSign, Percent, type LucideIcon } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { useNow } from "@/hooks/useNow";
import { cn } from "@/lib/cn";
import type { Dict } from "@/lib/i18n/dictionary";
import type { DisplayDriver } from "@/lib/macro";
import type { SignalResponse } from "@/lib/market-api";
import type { DirectionScore, UpcomingEvent } from "@/lib/types";
import { biasOf, signedPts, StrengthBar } from "./TechnicalEvidence";

const ROWS: { component: "dxy" | "us10y"; driver: "dxy" | "yields"; Icon: LucideIcon }[] = [
  { component: "dxy", driver: "dxy", Icon: DollarSign },
  { component: "us10y", driver: "yields", Icon: Percent },
];

const EFFECT = {
  bullish: { Icon: ArrowUpRight, chip: "border-bull/40 bg-bull/10 text-bull" },
  bearish: { Icon: ArrowDownRight, chip: "border-bear/40 bg-bear/10 text-bear" },
  neutral: { Icon: ArrowRight, chip: "border-line-strong bg-raised text-fg-2" },
} as const;

/** Impact pips from the release's risk weight: the Fed (0.9), CPI (0.8) and payrolls (0.75) are all high. */
const pips = (w: number) => (w >= 0.75 ? 3 : w >= 0.5 ? 2 : 1);
const IMPACT_KEY = { 3: "high", 2: "medium", 1: "low" } as const;

/** 2d 5h / 3h 12m / 12m, with the current language's unit words. */
function duration(ms: number, u: Dict["ticker"]["duration"]) {
  const total = Math.max(0, Math.floor(ms / 60_000));
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  if (d > 0) return `${d}${u.d} ${h}${u.h}`;
  if (h > 0) return `${h}${u.h} ${m}${u.m}`;
  return `${m}${u.m}`;
}

const MN_WEEKDAY = ["Ням", "Даваа", "Мягмар", "Лхагва", "Пүрэв", "Баасан", "Бямба"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "Tue, Nov 10, 13:30" / "Мягмар, 11-10 13:30" (UTC). Built by hand for Mongolian: browsers often lack its date data. */
function eventWhen(ms: number, lang: string) {
  const d = new Date(ms);
  if (lang === "mn") return `${MN_WEEKDAY[d.getUTCDay()]}, ${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
}

export function MacroDrivers({
  score,
  drivers,
  events,
  className,
}: {
  score: SignalResponse["score"];
  drivers: DisplayDriver[];
  /** market.upcomingEvents: the next 7 days, soonest first. */
  events: UpcomingEvent[];
  className?: string;
}) {
  const { t } = useI18n();
  const mp = t.macroPanel;
  const dir: DirectionScore | undefined = score.direction;

  return (
    <Panel
      id="macro"
      title={t.macro.title}
      collapsible
      meta={dir && <span className="num">{t.gauge.fundamental(signedPts(dir.fundamentalPoints), Math.round(dir.fundamentalMax))}</span>}
      className={className}
    >
      {/* Impact rows */}
      <ul className="divide-y divide-line border-t border-line">
        {ROWS.map(({ component, driver, Icon }) => {
          const c = score.components.find((x) => x.id === component);
          const d = drivers.find((x) => x.id === driver);
          if (!c) return null;
          const bias = biasOf(c, score.thresholds.neutral);
          const effect = EFFECT[bias];
          // The engine's points, rescaled like the header's, so the rows always add up to it.
          const row = dir?.inputs?.find((x) => x.id === c.id);
          const pts = row ? row.points : c.available ? c.weight * c.score : 0;
          const maxPts = row ? row.maxPoints : c.weight;
          return (
            <li key={component} className="py-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <Icon aria-hidden className="size-4 shrink-0 text-fg-3" />
                <span className="text-sm font-medium text-fg">{t.macro.name[driver] ?? c.label}</span>
                {c.available && d && d.source !== "unavailable" ? (
                  <>
                    <span className="num text-sm text-fg">{d.change || c.reading}</span>
                    <ArrowRight aria-hidden className="size-3.5 text-fg-3" />
                    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-semibold", effect.chip)}>
                      <effect.Icon aria-hidden className="size-3.5" />
                      {mp.effect[bias]}
                    </span>
                  </>
                ) : (
                  <span className="text-xs text-risk">{t.macro.unavailable}</span>
                )}
              </div>
              <div className="mt-2 flex items-center gap-3">
                <StrengthBar value={c.available ? c.score : 0} className="flex-1" />
                <span className="num w-[5.75rem] text-right text-sm whitespace-nowrap text-fg">
                  {signedPts(pts)}
                  <span className="text-fg-3"> / {maxPts}</span>
                </span>
              </div>
              {d && d.source !== "unavailable" && d.value && (
                <p className="num mt-1 text-2xs text-fg-3">{d.value}</p>
              )}
              {d?.detail && (
                <details className="group mt-1">
                  <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-2xs text-fg-3 hover:text-fg-2 [&::-webkit-details-marker]:hidden">
                    <ChevronRight aria-hidden className="size-3 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                    {mp.details}
                  </summary>
                  <p lang="en" className="mt-1 max-w-[60ch] text-xs leading-relaxed text-fg-2">
                    {d.detail}
                  </p>
                </details>
              )}
            </li>
          );
        })}
      </ul>

      <EventTimeline events={events} active={dir?.calendarDiscount ? dir.calendarEvent : null} />
    </Panel>
  );
}

function EventTimeline({ events, active }: { events: UpcomingEvent[]; active: DirectionScore["calendarEvent"] }) {
  const { t, lang } = useI18n();
  const mp = t.macroPanel;
  const now = useNow(30_000);

  return (
    <section aria-labelledby="release-timeline" className="mt-4 border-t border-line pt-4">
      <h3 id="release-timeline" className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-fg-2 uppercase">
        <CalendarClock aria-hidden className="size-3.5 text-fg-3" />
        {mp.timeline}
      </h3>
      {events.length === 0 ? (
        <p className="mt-2 text-sm text-fg-3">{mp.empty}</p>
      ) : (
        <ol className="relative mt-3 space-y-3 border-l border-line-strong pl-4">
          {events.map((e) => {
            const at = Date.parse(e.time);
            const n = pips(e.riskWeight);
            const isActive = active !== null && active.time === e.time && active.name === e.name;
            const countdown = now === null ? "" : at > now.getTime() ? mp.in(duration(at - now.getTime(), t.ticker.duration)) : mp.released;
            const when = eventWhen(at, lang);
            return (
              <li key={`${e.name}-${e.time}`} className="relative">
                {/* Dot on the line */}
                <span
                  aria-hidden
                  className={cn("absolute top-1.5 -left-[1.3rem] size-2.5 rounded-full border-2 border-panel", isActive ? "bg-risk" : "bg-fg-3")}
                />
                <div className={cn("rounded-lg px-3 py-2", isActive ? "border border-risk/40 bg-risk/10" : "bg-raised/50")}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="text-sm font-medium text-fg">{t.eventName(e.name)}</p>
                    <p className={cn("num text-xs font-semibold", isActive ? "text-risk" : "text-fg-2")}>{countdown}</p>
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-fg-3">
                    <span className="num">{when} UTC ({new Date(at + 8 * 3600_000).toISOString().slice(11, 16)} МН)</span>
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className="flex items-end gap-px">
                        {[1, 2, 3].map((i) => (
                          <span key={i} className={cn("w-[3px] rounded-[1px]", i <= n ? "bg-risk" : "bg-line")} style={{ height: 4 + i * 2 }} />
                        ))}
                      </span>
                      {t.macro.impact[IMPACT_KEY[n as 1 | 2 | 3]]}
                    </span>
                    <span>{t.ticker.typicalMove(e.expectedMove)}</span>
                  </p>
                  {isActive && <p className="mt-1 text-2xs font-semibold text-risk">{mp.discounting}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
