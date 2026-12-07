"use client";

import { BadgeCheck, ChevronDown, CircleCheck, CircleX, Hourglass, Lock, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { Skeleton } from "@/components/ui/Skeleton";
import type { SetupTrackState } from "@/hooks/useSetupTrack";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtR, fmtUtcTime } from "@/lib/format";
import type { TieredSignal } from "@/lib/tier/access";
import { SideBadge } from "./trade-cards";

const OUTCOME: Record<TieredSignal["outcome"], { Icon: LucideIcon; tone: string }> = {
  OPEN: { Icon: Hourglass, tone: "text-risk" },
  WIN: { Icon: CircleCheck, tone: "text-bull" },
  LOSS: { Icon: CircleX, tone: "text-bear" },
};

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div>
      <p className="text-xs text-fg-3">{label}</p>
      <p className={cn("num mt-1 text-2xl leading-none", tone ?? "text-fg")}>{value}</p>
      {note && <p className="mt-1 text-2xs text-fg-3">{note}</p>}
    </div>
  );
}

/**
 * The public Strict Trend track record: the "verified & unedited" badge, lifetime statistics over
 * every recorded setup (the same for every plan, losses included), and the setups themselves as
 * the server shaped them for this plan (lib/tier/access.ts). A Free row that is still delayed
 * arrives without prices: there is nothing to unblur.
 */
export function SetupTrackRecord({
  state,
  onLoadMore,
  className,
}: {
  state: SetupTrackState;
  onLoadMore: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const v = t.verified;
  const [openId, setOpenId] = useState<string | null>(null);

  let body: React.ReactNode;
  if (state.status === "loading") {
    body = <div role="status"><p className="text-sm text-fg-3">{v.loading}</p><Skeleton /></div>;
  } else if (state.status === "error") {
    body = <p className="text-sm text-risk">{state.error}</p>;
  } else {
    const { stats, signals, tier, rules, since, priceBasis, nextBefore } = state.data;
    const decided = stats.wins + stats.losses;
    const premium = tier === "premium";
    body = (
      <>
        <div className="flex flex-wrap items-start gap-3 rounded-xl border border-bull/30 bg-bull/5 px-4 py-3">
          <BadgeCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-bull" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-bull">{v.badge}</p>
            <p className="mt-1 max-w-prose text-xs leading-relaxed text-fg-2">{v.badgeNote}</p>
            <p className="mt-1 text-2xs text-fg-3">
              {v.since(new Date(since).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }))} ·{" "}
              {v.basis(priceBasis)}
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-5">
          <Stat label={v.totalSetups} value={String(stats.totalSetups)} />
          <Stat
            label={v.winRate}
            value={stats.winRate === null ? "—" : `${Math.round(stats.winRate * 100)}%`}
            note={decided ? v.winsLosses(stats.wins, stats.losses) : v.noneClosed}
          />
          <Stat
            label={v.netR}
            value={decided ? fmtR(stats.netR) : "—"}
            note={v.netRNote}
            tone={decided ? (stats.netR >= 0 ? "text-bull" : "text-bear") : undefined}
          />
          <Stat
            label={v.profitFactor}
            value={stats.profitFactor === null ? "—" : stats.profitFactor.toFixed(2)}
            note={stats.profitFactor === null && stats.wins > 0 ? v.noLossesYet : v.profitFactorNote}
          />
          <Stat label={v.open} value={String(stats.open)} note={v.openNote} />
        </div>
        <p className="mt-4 max-w-prose text-xs leading-relaxed text-fg-3">{v.statsNote}</p>

        {signals.length === 0 ? (
          <p className="mt-5 rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-3">{v.empty}</p>
        ) : (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">{v.caption}</caption>
              <thead>
                <tr className="text-left text-2xs text-fg-3">
                  <th scope="col" className="pb-2 font-normal">{v.detected}</th>
                  <th scope="col" className="pb-2 font-normal">{v.setup}</th>
                  <th scope="col" className="pb-2 font-normal" title={v.alignedHelp}>{v.alignment}</th>
                  <th scope="col" className="pb-2 text-right font-normal">{v.levels}</th>
                  <th scope="col" className="pb-2 text-right font-normal">{v.rr}</th>
                  <th scope="col" className="pb-2 font-normal">{v.status}</th>
                  <th scope="col" className="pb-2 text-right font-normal">{v.result}</th>
                </tr>
              </thead>
              <tbody>
                {signals.map((s) => {
                  const o = OUTCOME[s.outcome];
                  const long = s.direction === "BUY";
                  const expandable = !!s.timeframeBreakdown;
                  const open = openId === s.id;
                  return (
                    <Fragment key={s.id}>
                      <tr className="border-t border-line align-top">
                        <td className="num py-2 text-xs text-fg-2">{fmtWhen(s.detectedAt)}</td>
                        <td className="py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <SideBadge side={long ? "long" : "short"} />
                            <span className="text-fg">
                              {s.tf} · {t.decision.pattern[s.pattern](long)}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 text-xs text-fg-2">
                          {expandable ? (
                            <button
                              type="button"
                              aria-expanded={open}
                              onClick={() => setOpenId(open ? null : s.id)}
                              className="inline-flex items-center gap-1 text-fg-2 hover:text-fg"
                            >
                              <ChevronDown aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
                              {s.alignment.label}
                            </button>
                          ) : (
                            s.alignment.label
                          )}
                        </td>
                        <td className="num py-2 text-right text-xs text-fg-2">
                          {s.locked ? (
                            <span className="inline-flex items-center gap-1 text-fg-3">
                              <Lock aria-hidden className="size-3" />
                              {s.unlocksAt ? v.unlocks(fmtUtcTime(s.unlocksAt)) : v.statusName.delayed}
                            </span>
                          ) : (
                            `${fmtLevel(s.entry!)} / ${fmtLevel(s.sl!)} / ${fmtLevel(s.tp!)}`
                          )}
                        </td>
                        <td className="num py-2 text-right text-xs text-fg-2">{s.rr === null ? "—" : `${s.rr.toFixed(2)}`}</td>
                        <td className="py-2">
                          <span className={cn("inline-flex items-center gap-1.5 text-xs", s.locked ? "text-fg-3" : o.tone)}>
                            {s.locked ? <Lock aria-hidden className="size-3.5" /> : <o.Icon aria-hidden className="size-3.5" />}
                            {s.status === "closed" ? v.outcome[s.outcome] : v.statusName[s.status]}
                          </span>
                        </td>
                        <td
                          className={cn(
                            "num py-2 text-right",
                            s.resultR === null ? "text-fg-3" : s.resultR >= 0 ? "text-bull" : "text-bear",
                          )}
                        >
                          {s.resultR === null ? "—" : fmtR(s.resultR)}
                        </td>
                      </tr>
                      {open && s.timeframeBreakdown && (
                        <tr>
                          <td colSpan={7} className="pb-3">
                            <p className="text-2xs font-semibold tracking-wide text-fg-3 uppercase">{v.breakdownTitle}</p>
                            <ul className="mt-1.5 grid gap-1 text-xs sm:grid-cols-2">
                              {s.timeframeBreakdown.map((b) => (
                                <li key={b.tf} className="flex gap-2">
                                  <span
                                    className={cn(
                                      "num w-9 shrink-0 font-semibold",
                                      !b.data ? "text-fg-3" : b.aligned ? (long ? "text-bull" : "text-bear") : "text-fg-2",
                                    )}
                                  >
                                    {b.tf}
                                  </span>
                                  <span className="text-fg-2">{b.reason}</span>
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {nextBefore && (
          <button
            type="button"
            onClick={onLoadMore}
            disabled={state.loadingMore}
            className="mt-3 rounded-md border border-line-strong px-3 py-1.5 text-xs text-fg-2 hover:text-fg disabled:opacity-60"
          >
            {v.loadMore}
          </button>
        )}

        {!premium && (
          <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-3">
            <Lock aria-hidden className="size-3.5" />
            {v.historyNote(rules.freeHistoryDays)} {t.tier.lockedBreakdown}
            <Link href="/pricing" className="text-fg-2 underline-offset-2 hover:text-fg hover:underline">
              {t.tier.seePlans}
            </Link>
          </p>
        )}
      </>
    );
  }

  return (
    <Panel
      id="track-record"
      title={v.title}
      collapsible
      meta={
        state.status === "ready" ? (
          <span className={cn("rounded border px-1.5 py-0.5 text-2xs font-semibold", state.data.tier === "premium" ? "border-info/40 text-info" : "border-line-strong text-fg-2")}>
            {state.data.tier === "premium" ? t.tier.premium : t.tier.free}
          </span>
        ) : undefined
      }
      className={className}
    >
      {body}
    </Panel>
  );
}
