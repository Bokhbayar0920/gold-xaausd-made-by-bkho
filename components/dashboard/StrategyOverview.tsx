"use client";

import { ArrowDownRight, ArrowUpRight, CircleSlash, Gauge, Lock, ShieldAlert, type LucideIcon } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtUtcTime } from "@/lib/format";
import type { MultiState, PreviewMultiState, PublicSetup, Regime, StrategySetup, Zone } from "@/lib/signal/multi/types";

const REGIME_TONE: Record<Regime, string> = {
  trending: "text-info border-info/40 bg-info/10",
  ranging: "text-fg-2 border-line-strong bg-raised",
  breakout: "text-risk border-risk/40 bg-risk/10",
  "high-volatility": "text-serious border-serious/40 bg-serious/10",
  unclear: "text-fg-3 border-line bg-transparent",
};

const isFull = (m: MultiState | PreviewMultiState): m is MultiState => !("locked" in m);

function volState(ratio: number | null): "calm" | "normal" | "elevated" | "high" | null {
  if (ratio === null) return null;
  if (ratio < 0.8) return "calm";
  if (ratio < 1.2) return "normal";
  if (ratio < 1.8) return "elevated";
  return "high";
}

function SetupLine({ s }: { s: StrategySetup | PublicSetup }) {
  const long = s.side === "long";
  const Icon: LucideIcon = long ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Icon aria-hidden className={cn("size-3.5", long ? "text-bull" : "text-bear")} />
      <span className="font-medium text-fg">{s.name}</span>
      <span className="text-fg-3">
        · {s.tf} · {s.variant}
      </span>
    </span>
  );
}

/**
 * The regime-aware multi-strategy view (lib/signal/multi): the market regime per chart, which
 * strategy modules are active, what they watch, and the decision with exactly which strategy
 * produced it and why. Signal-triggering, supporting, rejected and inactive are kept apart.
 * Free accounts get the server's price-free version (no levels, no readings, no confirmation text).
 */
export function StrategyOverview({ multi, className }: { multi: MultiState | PreviewMultiState | undefined; className?: string }) {
  const { t } = useI18n();
  const m = t.multi;
  if (!multi) return null;
  const full = isFull(multi) ? multi : null;
  const d = multi.decision;
  const verdictTone = d.verdict === "BUY" ? "text-bull" : d.verdict === "SELL" ? "text-bear" : "text-fg";
  const vol = full?.primary ? volState(full.primary.atrRatio) : null;
  const conflict = full ? full.decision.conflicts : "conflict" in d && d.conflict ? true : null;

  return (
    <Panel
      id="strategy-overview"
      title={m.title}
      collapsible
      meta={
        <span className="inline-flex items-center gap-1">
          <span className={cn("rounded border px-1.5 py-0.5 text-2xs font-semibold", multi.live ? "border-bull/40 text-bull" : "border-line-strong text-fg-2")}>
            {multi.live ? m.live : m.shadow}
          </span>
          <InfoTip term={multi.live ? m.live : m.shadow}>{multi.live ? m.liveNote : m.shadowNote}</InfoTip>
        </span>
      }
      className={className}
    >
      {multi.status === "unavailable" ? (
        <p className="flex items-start gap-2 text-sm text-risk">
          <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {m.unavailable}
        </p>
      ) : (
        <div className="space-y-5 text-sm">
          {/* Regime: the headline chart, then every chart. */}
          <section aria-label={m.primaryRegime} className="flex flex-wrap items-start gap-x-8 gap-y-3">
            <div>
              <p className="text-xs text-fg-3">
                {m.primaryRegime} ({multi.primary?.tf ?? "1H"})
              </p>
              {multi.primary ? (
                <p className="mt-1 flex flex-wrap items-baseline gap-2">
                  <span className={cn("rounded-md border px-2 py-0.5 text-base font-semibold", REGIME_TONE[multi.primary.regime])}>{m.regime[multi.primary.regime]}</span>
                  <span className="text-2xs text-fg-3">{m.heldBars(multi.primary.heldBars)}</span>
                </p>
              ) : (
                <p className="mt-1 text-fg-3">—</p>
              )}
              {multi.primary && <p className="mt-1 max-w-sm text-xs text-fg-3">{m.regimeHint[multi.primary.regime]}</p>}
            </div>
            {vol && (
              <div>
                <p className="flex items-center gap-1 text-xs text-fg-3">
                  <Gauge aria-hidden className="size-3.5" />
                  {m.volatility}
                </p>
                <p className={cn("mt-1 text-base font-semibold", vol === "high" ? "text-serious" : vol === "elevated" ? "text-risk" : "text-fg")}>{m.volState[vol]}</p>
                <p className="text-2xs text-fg-3">ATR {full!.primary!.atrRatio?.toFixed(2)}×</p>
              </div>
            )}
          </section>

          <ul className="flex flex-wrap gap-1.5" aria-label={m.regimeLabel}>
            {multi.regimes.map((r) => {
              const reasons = full ? full.regimes.find((x) => x.tf === r.tf)?.reasons.join(" · ") : undefined;
              return (
                <li key={r.tf} title={reasons} className={cn("rounded border px-1.5 py-0.5 text-2xs", r.data ? REGIME_TONE[r.regime] : "border-line text-fg-3")}>
                  <span className="num font-semibold">{r.tf}</span> {r.data ? m.regime[r.regime] : "—"}
                </li>
              );
            })}
          </ul>

          {/* The decision: exactly which strategy produced it, and why. */}
          <section aria-labelledby="multi-decision" className="rounded-xl border border-line px-4 py-3">
            <h3 id="multi-decision" className="text-xs font-semibold tracking-wide text-fg-2 uppercase">
              {m.verdictTitle}
            </h3>
            <p className={cn("mt-1 text-2xl font-extrabold", verdictTone)}>{m.verdict[d.verdict]}</p>
            {d.selected && (
              <p className="mt-1 text-xs">
                <span className="text-fg-3">{m.signal}: </span>
                <SetupLine s={d.selected} />
                <span className="text-fg-3"> · {m.regime[d.selected.regime]} · {fmtUtcTime(d.selected.triggeredAt)}</span>
              </p>
            )}
            {full?.decision.selected ? (
              <dl className="num mt-3 grid grid-cols-4 gap-2 text-xs">
                {[
                  [m.entry, fmtLevel(full.decision.selected.entry)],
                  [m.stop, fmtLevel(full.decision.selected.stopLoss)],
                  [m.target, fmtLevel(full.decision.selected.takeProfit)],
                  [m.rr, `${full.decision.selected.rewardToRisk.toFixed(2)} (${full.decision.selected.netRewardToRisk.toFixed(2)} net)`],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-2xs text-fg-3">{k}</dt>
                    <dd className="text-fg">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : d.selected ? (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-3">
                <Lock aria-hidden className="size-3.5" />
                {m.levelsPremium}
              </p>
            ) : null}
            {full?.decision.selected && (
              <ul className="mt-3 space-y-1 text-xs text-fg-2">
                {full.decision.selected.confirmations.map((c) => (
                  <li key={c.key}>
                    • {c.text}
                    {c.fromStrategy && <span className="text-fg-3"> ({m.supporting.toLowerCase()})</span>}
                  </li>
                ))}
              </ul>
            )}
            {d.reasons.length > 0 && <p className="mt-2 text-xs text-fg-3">{d.reasons.join(" ")}</p>}
            {conflict && (
              <p className="mt-2 text-xs text-risk">
                {m.conflict}: {typeof conflict === "object" ? conflict.resolution : "BUY / SELL"}
              </p>
            )}
            {d.supporting.length > 0 && (
              <div className="mt-3">
                <p className="text-2xs text-fg-3">{m.supporting}</p>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {d.supporting.map((s) => (
                    <li key={s.id}>
                      <SetupLine s={s} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Modules: active / inactive / off. */}
          <section aria-labelledby="multi-modules">
            <h3 id="multi-modules" className="text-xs font-semibold tracking-wide text-fg-2 uppercase">
              {m.modules}
            </h3>
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
              {multi.modules.map((mod) => (
                <li key={mod.strategy} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2">
                  <span className="flex items-center gap-2">
                    {mod.state === "disabled" && <CircleSlash aria-hidden className="size-3.5 text-fg-3" />}
                    <span className={mod.state === "active" ? "text-fg" : "text-fg-3"}>{mod.name}</span>
                    <span
                      className={cn(
                        "rounded px-1.5 text-2xs",
                        mod.state === "active" ? "bg-info/10 text-info" : mod.state === "disabled" ? "bg-raised text-fg-3" : "bg-raised text-fg-2",
                      )}
                    >
                      {m.moduleState[mod.state]}
                    </span>
                  </span>
                  <span className="text-2xs text-fg-3">
                    {mod.note} · {mod.alerts ? m.alertsOn : m.alertsOff}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {/* Zones the modules watch (prices for Premium). */}
          <details className="group">
            <summary className="cursor-pointer text-xs font-semibold tracking-wide text-fg-2 uppercase">{m.zones}</summary>
            {multi.zones.length === 0 ? (
              <p className="mt-2 text-xs text-fg-3">{m.noZones}</p>
            ) : (
              <ul className="mt-2 space-y-2 text-xs">
                {(["asian-range", "range", "compression", "fvg", "liquidity"] as Zone["kind"][]).map((kind) => {
                  const zs = multi.zones.filter((z) => z.kind === kind);
                  if (!zs.length) return null;
                  return (
                    <li key={kind}>
                      <p className="text-fg-2">{m.zoneKind[kind]}</p>
                      <ul className="mt-0.5 space-y-0.5 text-fg-3">
                        {zs.slice(0, 6).map((z, k) => {
                          // Premium zones carry prices; Free ones were stripped on the server.
                          const p = "low" in z ? (z as Zone) : null;
                          return (
                            <li key={k} className="num">
                              {z.label} · {z.state}
                              {p && <span className="text-fg-2"> · {p.low === p.high ? fmtLevel(p.low) : `${fmtLevel(p.low)}–${fmtLevel(p.high)}`}</span>}
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            )}
          </details>

          {/* Rejected setups and why. */}
          <details>
            <summary className="cursor-pointer text-xs font-semibold tracking-wide text-fg-2 uppercase">
              {m.rejected(full ? full.decision.rejected.length : "rejectedCount" in d ? d.rejectedCount : 0)}
            </summary>
            {full ? (
              full.decision.rejected.length === 0 ? (
                <p className="mt-2 text-xs text-fg-3">{m.rejectedNone}</p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-xs">
                  {full.decision.rejected.slice(0, 12).map((r) => (
                    <li key={r.setup.id}>
                      <SetupLine s={r.setup} />
                      <p className="text-fg-3">{r.reasons.join(" ")}</p>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-3">
                <Lock aria-hidden className="size-3.5" />
                {t.tier.lockedBreakdown}
              </p>
            )}
          </details>

          <p className="text-xs text-fg-3">
            <span className="font-semibold text-fg-2">{m.performance}: </span>
            {m.noPerformance}
          </p>
        </div>
      )}
    </Panel>
  );
}
