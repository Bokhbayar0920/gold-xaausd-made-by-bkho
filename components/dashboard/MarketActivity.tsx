"use client";

import { Activity, Lock, Shuffle } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtUtcTime } from "@/lib/format";
import { reading } from "@/lib/signal/activity/reading";
import type { ActivityEvent, ActivityStatus, MarketActivity as Activity_, PreviewMarketActivity, TwoWayState } from "@/lib/signal/activity/types";

const STATUS_TONE: Record<ActivityStatus, string> = {
  developing: "bg-info/10 text-info",
  confirmed: "bg-line-strong text-fg",
  invalidated: "bg-raised text-fg-3 line-through",
  expired: "bg-raised text-fg-3",
};

const isFull = (a: Activity_ | PreviewMarketActivity): a is Activity_ => !("locked" in a);



/**
 * Market Activity (lib/signal/activity): observable events on closed bars with their levels, status and
 * measured reliability. Deliberately NOT a signal panel: no BUY / SELL, no bias arrows, no alerts, and
 * it doesn't touch the verdict. Free accounts see what happened and when, without the price levels.
 */
export function MarketActivity({ activity, className }: { activity: Activity_ | PreviewMarketActivity | undefined; className?: string }) {
  const { t } = useI18n();
  const a = t.activity;
  if (!activity) return null;
  const full = isFull(activity) ? activity : null;
  const stats = activity.stats.filter((s) => s.sample > 0);

  return (
    <Panel
      id="market-activity"
      title={
        <span className="inline-flex items-center gap-1.5">
          <Activity aria-hidden className="size-4" />
          {a.title}
        </span>
      }
      collapsible
      meta={<InfoTip term={a.title}>{a.note}</InfoTip>}
      className={className}
    >
      <p className="mb-3 text-xs text-fg-3">{a.note}</p>
      {activity.status === "unavailable" ? (
        <p className="text-sm text-risk">{a.unavailable}</p>
      ) : (
        <div className="space-y-4 text-sm">
          {activity.twoWay.length > 0 && (
            <ul className="space-y-2">
              {activity.twoWay.slice(0, 3).map((w) => {
                const kinds = w.kinds.map((k) => a.kind[k]).join(", ");
                return (
                  <li key={`${w.tf}:${w.since}`} className="flex items-start gap-2 rounded-lg border border-dashed border-line-strong px-3 py-2 text-xs">
                    <Shuffle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-fg-2" />
                    <span>
                      <span className="font-semibold text-fg">{a.twoWay}</span>
                      <span className="text-fg-3">
                        {" "}
                        · {w.tf} · {fmtUtcTime(w.since)}–{fmtUtcTime(w.until)}
                      </span>
                      <br />
                      <span className="text-fg-2">
                        {full ? a.twoWayText(w.events, kinds, fmtLevel((w as TwoWayState).low), fmtLevel((w as TwoWayState).high)) : a.twoWayLocked(w.events, kinds)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {activity.events.length === 0 ? (
            <p className="text-xs text-fg-3">{a.none}</p>
          ) : (
            <>
              {(() => {
                const live = activity.events.filter((e) => e.status === "developing" || e.status === "confirmed");
                const resolved = activity.events.filter((e) => e.status === "invalidated" || e.status === "expired");
                return (
                  <>
                    {live.length === 0 ? <p className="text-xs text-fg-3">{a.noLive}</p> : <EventList events={live} full={!!full} />}
                    {resolved.length > 0 && (
                      <details>
                        <summary className="cursor-pointer text-xs font-semibold tracking-wide text-fg-2 uppercase">{a.resolved(resolved.length)}</summary>
                        <div className="mt-2">
                          <EventList events={resolved} full={!!full} />
                        </div>
                      </details>
                    )}
                  </>
                );
              })()}
            </>
          )}
          {!full && activity.events.length > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-fg-3">
              <Lock aria-hidden className="size-3.5" />
              {a.levelsLocked}
            </p>
          )}

          {stats.length > 0 && (
            <section aria-labelledby="activity-stats">
              <h3 id="activity-stats" className="text-xs font-semibold tracking-wide text-fg-2 uppercase">
                {a.statsTitle}
              </h3>
              <div className="mt-2 overflow-x-auto">
                <table className="num w-full min-w-[30rem] text-xs">
                  <thead className="text-2xs text-fg-3">
                    <tr className="text-left">
                      <th scope="col" className="py-1 pr-2 font-normal">{a.statsCols.event}</th>
                      <th scope="col" className="py-1 pr-2 font-normal">{a.statsCols.tf}</th>
                      <th scope="col" className="py-1 pr-2 text-right font-normal">{a.statsCols.sample}</th>
                      <th scope="col" className="py-1 pr-2 text-right font-normal">{a.statsCols.rate}</th>
                      <th scope="col" className="py-1 pr-2 text-right font-normal">{a.statsCols.baseline}</th>
                      <th scope="col" className="py-1 pr-2 text-right font-normal">{a.statsCols.net}</th>
                      <th scope="col" className="py-1 font-normal">{a.statsCols.verdict}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.map((s) => {
                      const r = reading(s);
                      return (
                        <tr key={`${s.kind}:${s.tf}`} className="border-t border-line">
                          <th scope="row" className="py-1 pr-2 text-left font-normal text-fg-2">{a.kind[s.kind]}</th>
                          <td className="py-1 pr-2 text-fg-3">{s.tf}</td>
                          <td className="py-1 pr-2 text-right text-fg-2">{s.sample}</td>
                          <td className="py-1 pr-2 text-right text-fg-2">{s.hitRate === null ? "—" : `${Math.round(s.hitRate * 100)}%`}</td>
                          <td className="py-1 pr-2 text-right text-fg-3">50%</td>
                          <td className="py-1 pr-2 text-right text-fg-2">{s.netPerEvent === null ? "—" : `$${s.netPerEvent.toFixed(2)}`}</td>
                          <td className={cn("py-1", r === "tooFew" || r === "noEdge" ? "text-fg-3" : "text-fg-2")}>{a[r]}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-2xs leading-relaxed text-fg-3">{a.statsNote}</p>
            </section>
          )}
        </div>
      )}
    </Panel>
  );
}

function EventList({ events, full }: { events: (ActivityEvent | PreviewMarketActivity["events"][number])[]; full: boolean }) {
  const { t } = useI18n();
  const a = t.activity;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line">
              {events.map((e) => {
                const ev = full ? (e as ActivityEvent) : null;
                return (
                  <li key={e.id} className="px-3 py-2 text-xs">
                    <p className="flex flex-wrap items-center gap-1.5">
                      <span className={cn("rounded px-1.5 text-2xs font-semibold", STATUS_TONE[e.status])}>{a.status[e.status]}</span>
                      <span className="font-medium text-fg">{a.kind[e.kind]}</span>
                      <span className="text-fg-3">
                        · {e.tf} · {a.detected} {fmtUtcTime(e.detectedAt)}
                        {e.merged > 0 && <> · {a.merged(e.merged)}</>}
                      </span>
                    </p>
                    {ev && (
                      <>
                        <p className="mt-0.5 text-fg-2">{ev.description}</p>
                        <dl className="num mt-1 grid grid-cols-1 gap-x-4 text-fg-3 sm:grid-cols-3">
                          <div>
                            <dt className="inline">{a.detectionPrice}: </dt>
                            <dd className="inline text-fg-2">{fmtLevel(ev.detectionPrice)}</dd>
                          </div>
                          <div>
                            <dt className="inline">{a.reference}: </dt>
                            <dd className="inline text-fg-2">{fmtLevel(ev.referenceLevel)}</dd>
                          </div>
                          <div>
                            <dt className="inline">{a.cancel}: </dt>
                            <dd className="inline text-fg-2">{fmtLevel(ev.invalidationLevel)}</dd>
                          </div>
                        </dl>
                        <p className="text-2xs text-fg-3">{ev.invalidation}</p>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
  );
}
