"use client";

/**
 * International news, the macro side of every setup: the dollar index and the US 10-year yield (how
 * they moved against the prior close, and which way that leans for gold) and the scheduled US
 * releases of the next 7 days (Fed, CPI, payrolls) with a live countdown. It is context, not a
 * signal: the Strict Trend engine (lib/signal/setups/engine.ts) keeps scalp and day setups out of the release windows; the Range engine does not.
 */
import { CalendarClock, DollarSign, Percent, type LucideIcon } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { useNow } from "@/hooks/useNow";
import { cn } from "@/lib/cn";
import type { Dict } from "@/lib/i18n/dictionary";
import type { DisplayDriver } from "@/lib/macro";
import type { UpcomingEvent } from "@/lib/types";

const ROWS: { driver: "dxy" | "yields"; Icon: LucideIcon }[] = [
  { driver: "dxy", Icon: DollarSign },
  { driver: "yields", Icon: Percent },
];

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

/** The driver's lean for gold: "supports" (bullish), "weighs" (bearish) or "mixed". */
const LEAN = {
  supports: "border-bull/40 bg-bull/10 text-bull",
  weighs: "border-bear/40 bg-bear/10 text-bear",
  mixed: "border-line-strong bg-raised text-fg-2",
} as const;

export function NewsPanel({ drivers, events, className }: { drivers: DisplayDriver[]; events: UpcomingEvent[]; className?: string }) {
  const { t, lang } = useI18n();
  const mp = t.macroPanel;
  const now = useNow(30_000);

  return (
    <Panel id="macro" title={t.macro.title} collapsible className={className}>
      <ul className="divide-y divide-line border-t border-line">
        {ROWS.map(({ driver, Icon }) => {
          const d = drivers.find((x) => x.id === driver);
          if (!d) return null;
          const ok = d.source !== "unavailable";
          return (
            <li key={driver} className="py-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <Icon aria-hidden className="size-4 shrink-0 text-fg-3" />
                <span className="text-sm font-medium text-fg">{t.macro.name[driver] ?? d.name}</span>
                {ok ? (
                  <>
                    <span className="num text-sm text-fg">{d.value}</span>
                    {d.change && <span className="num text-xs text-fg-2">{d.change}</span>}
                    <span className={cn("rounded-full border px-2 py-0.5 text-2xs font-semibold", LEAN[d.effect])}>{t.macro.effect[d.effect]}</span>
                  </>
                ) : (
                  <span className="text-xs text-risk">{t.macro.unavailable}</span>
                )}
              </div>
              {d.detail && (
                <p lang="en" className="mt-1 max-w-[60ch] text-xs leading-relaxed text-fg-3">
                  {d.detail}
                </p>
              )}
            </li>
          );
        })}
      </ul>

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
              const countdown = now === null ? "" : at > now.getTime() ? mp.in(duration(at - now.getTime(), t.ticker.duration)) : mp.released;
              return (
                <li key={`${e.name}-${e.time}`} className="relative">
                  <span aria-hidden className="absolute top-1.5 -left-[1.3rem] size-2.5 rounded-full border-2 border-panel bg-fg-3" />
                  <div className="rounded-lg bg-raised/50 px-3 py-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <p className="text-sm font-medium text-fg">{t.eventName(e.name)}</p>
                      <p className="num text-xs font-semibold text-fg-2">{countdown}</p>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-fg-3">
                      <span className="num">
                        {eventWhen(at, lang)} UTC ({new Date(at + 8 * 3600_000).toISOString().slice(11, 16)} МН)
                      </span>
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
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </Panel>
  );
}
