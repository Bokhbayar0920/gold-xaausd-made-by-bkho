"use client";

import { ArrowDownRight, ArrowUpRight, CircleCheck, CircleX, Clock, Hourglass, Lock, type LucideIcon } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import type { TrackRecordState } from "@/hooks/useTrackRecord";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtR } from "@/lib/format";
import type { HistoryEntry } from "@/lib/market-api";

const OUTCOME: Record<HistoryEntry["outcome"], { Icon: LucideIcon; tone: string }> = {
  pending: { Icon: Clock, tone: "text-fg-3" },
  active: { Icon: Hourglass, tone: "text-risk" },
  win: { Icon: CircleCheck, tone: "text-bull" },
  loss: { Icon: CircleX, tone: "text-bear" },
  expired: { Icon: Clock, tone: "text-fg-3" },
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

/** How past signals played out: win rate, average result, and the recent calls. */
export function TrackRecordPanel({ state, className }: { state: TrackRecordState; className?: string }) {
  const { openAuth, status: authStatus } = useAuth();
  const { t: dict } = useI18n();
  const t = dict.track;

  let body: React.ReactNode;
  if (state.status === "loading") {
    body = <p className="text-sm text-fg-3">{t.loading}</p>;
  } else if (state.status === "error") {
    body = <p className="text-sm text-risk">{state.error}</p>;
  } else {
    const { stats, signals, access, priceBasis } = state.data;
    const decided = stats.wins + stats.losses;
    body = (
      <>
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
          <Stat
            label={t.winRate}
            value={stats.winRate === null ? "—" : `${Math.round(stats.winRate * 100)}%`}
            note={decided ? t.winsLosses(stats.wins, stats.losses) : t.noneResolved}
          />
          <Stat
            label={t.avg}
            value={stats.avgR === null ? "—" : fmtR(stats.avgR)}
            note={t.avgNote}
            tone={stats.avgR === null ? undefined : stats.avgR >= 0 ? "text-bull" : "text-bear"}
          />
          <Stat label={t.open} value={String(stats.open)} note={t.openNote} />
          <Stat label={t.expired} value={String(stats.expired)} note={t.expiredNote} />
        </div>

        <p className="mt-4 max-w-prose text-xs leading-relaxed text-fg-3">
          {t.explainer(priceBasis.startsWith("MT5:") ? t.basisMt5(priceBasis.slice(4)) : t.basisFutures(priceBasis))}
        </p>

        {signals.length > 0 && (
          <table className="mt-5 w-full text-sm">
            <caption className="sr-only">{t.caption}</caption>
            <thead>
              <tr className="text-left text-2xs text-fg-3">
                <th scope="col" className="pb-2 font-normal">{t.recorded}</th>
                <th scope="col" className="pb-2 font-normal">{t.call}</th>
                {access === "full" && (
                  <th scope="col" className="hidden pb-2 text-right font-normal md:table-cell">
                    {t.levels}
                  </th>
                )}
                <th scope="col" className="pb-2 font-normal">{t.outcomeCol}</th>
                <th scope="col" className="pb-2 text-right font-normal">{t.result}</th>
              </tr>
            </thead>
            <tbody>
              {signals.map((s) => {
                const o = OUTCOME[s.outcome];
                const Dir = s.direction === "long" ? ArrowUpRight : ArrowDownRight;
                return (
                  <tr key={s.id} className="border-t border-line">
                    <td className="num py-2 text-xs text-fg-2">{fmtWhen(s.createdAt)}</td>
                    <td className="py-2">
                      <span className="inline-flex items-center gap-1.5 text-fg">
                        <Dir aria-hidden className={cn("size-3.5", s.direction === "long" ? "text-bull" : "text-bear")} />
                        {dict.rec[s.verdict]}
                      </span>
                    </td>
                    {access === "full" && (
                      <td className="num hidden py-2 text-right text-xs text-fg-2 md:table-cell">
                        {s.levels
                          ? `${fmtLevel(s.levels.entry)} / ${fmtLevel(s.levels.sl)} / ${fmtLevel(s.levels.tp1)}`
                          : "—"}
                      </td>
                    )}
                    <td className="py-2">
                      <span className={cn("inline-flex items-center gap-1.5 text-xs", o.tone)}>
                        <o.Icon aria-hidden className="size-3.5" />
                        {t.outcome[s.outcome]}
                      </span>
                    </td>
                    <td
                      className={cn(
                        "num py-2 text-right",
                        s.rMultiple === null ? "text-fg-3" : s.rMultiple >= 0 ? "text-bull" : "text-bear",
                      )}
                    >
                      {s.rMultiple === null ? "—" : fmtR(s.rMultiple)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {access === "preview" && signals.length > 0 && authStatus !== "disabled" && (
          <p className="mt-3 flex items-center gap-2 text-xs text-fg-3">
            <Lock aria-hidden className="size-3.5" />
            {t.signInBefore}
            <button type="button" onClick={() => openAuth("sign-in")} className="text-fg-2 underline-offset-2 hover:text-fg hover:underline">
              {dict.account.signIn}
            </button>
            {t.signInAfter}
          </p>
        )}
      </>
    );
  }

  return (
    <Panel
      id="track-record"
      title={t.title}
      collapsible
      meta={state.status === "ready" ? <span>{t.count(state.data.stats.total)}</span> : undefined}
      className={className}
    >
      {body}
    </Panel>
  );
}
