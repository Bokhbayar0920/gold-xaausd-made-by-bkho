"use client";

import { ArrowDownRight, ArrowUpRight, Check, CircleSlash, Eye, Gauge, Lock, ShieldAlert, ShieldCheck, X, type LucideIcon } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtUtcTime } from "@/lib/format";
import perf from "@/lib/signal/multi/performance.json";
import type { EarlySetup, MultiState, PreviewMultiState, PublicSetup, Regime, StrategyId, StrategySetup, Zone } from "@/lib/signal/multi/types";

const REGIME_TONE: Record<Regime, string> = {
  trending: "text-info border-info/40 bg-info/10",
  ranging: "text-fg-2 border-line-strong bg-raised",
  breakout: "text-risk border-risk/40 bg-risk/10",
  reversal: "text-risk border-risk/40 bg-risk/5",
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

const Heading = ({ id, children }: { id: string; children: React.ReactNode }) => (
  <h3 id={id} className="text-xs font-semibold tracking-wide text-fg-2 uppercase">
    {children}
  </h3>
);

const LockedNote = ({ text }: { text: string }) => (
  <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-3">
    <Lock aria-hidden className="size-3.5 shrink-0" />
    {text}
  </p>
);

type Perf = { trades: number; winRate: number | null; profitFactor: number | null; expectancy: number | null };
const PERF = perf as unknown as {
  source?: string;
  period?: { holdoutFrom: string; to: string };
  passed?: boolean;
  original?: Perf;
  multi?: Perf;
  byStrategy?: Partial<Record<StrategyId, Perf>>;
};

/**
 * The regime-aware multi-strategy view (lib/signal/multi): which engine is primary, the market regime
 * per chart with its confidence, the decision and exactly which strategy produced it, the engine's
 * open signals, the PRE-SIGNAL watchlist (kept visibly apart from confirmed signals), what the modules
 * watch, what was rejected and why, and the out-of-sample backtest. Free accounts get the server's
 * price-free version (no levels, readings, conditions or confirmation text).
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
  const primaryEngine = multi.engine === "multi";
  const conf = full?.primary?.confidence;
  const trackedCount = full ? full.tracked.length : "trackedCount" in multi ? multi.trackedCount : 0;
  const guard = multi.guard;

  return (
    <Panel
      id="strategy-overview"
      title={m.title}
      collapsible
      meta={
        <span className="inline-flex items-center gap-1">
          <span
            className={cn(
              "rounded border px-1.5 py-0.5 text-2xs font-semibold uppercase",
              primaryEngine ? "border-bull/40 bg-bull/10 text-bull" : "border-line-strong text-fg-2",
            )}
          >
            {m.engineLabel}: {m.engineName[multi.engine]}
          </span>
          <InfoTip term={m.engineLabel}>{m.engineNote[multi.engine]}</InfoTip>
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
          {/* Regime: the headline chart with its confidence, then every chart. */}
          <section aria-label={m.primaryRegime} className="flex flex-wrap items-start gap-x-8 gap-y-3">
            <div className="min-w-0">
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
            {conf && (
              <div className="min-w-0">
                <p className="flex items-center gap-1 text-xs text-fg-3">
                  {m.confidence}
                  <InfoTip term={m.confidence}>{m.confNote}</InfoTip>
                </p>
                <p className={cn("mt-1 text-base font-semibold", conf.level === "high" ? "text-fg" : conf.level === "medium" ? "text-fg-2" : "text-risk")}>
                  {m.confLevel[conf.level]}
                </p>
                <details className="text-2xs text-fg-3">
                  <summary className="cursor-pointer">{m.confReadings(conf.met, conf.total)}</summary>
                  <ul className="mt-1 space-y-0.5">
                    {conf.items.map((it) => (
                      <li key={it.text} className="flex items-start gap-1">
                        {it.ok ? <Check aria-hidden className="mt-px size-3 shrink-0 text-bull" /> : <X aria-hidden className="mt-px size-3 shrink-0 text-fg-3" />}
                        <span className={it.ok ? "text-fg-2" : "text-fg-3"}>{it.text}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            )}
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
              const reading = full?.regimes.find((x) => x.tf === r.tf);
              const tip = reading ? `${reading.reasons.join(" · ")} · ${m.confReadings(reading.confidence.met, reading.confidence.total)}` : undefined;
              return (
                <li key={r.tf} title={tip} className={cn("rounded border px-1.5 py-0.5 text-2xs", r.data ? REGIME_TONE[r.regime] : "border-line text-fg-3")}>
                  <span className="num font-semibold">{r.tf}</span> {r.data ? m.regime[r.regime] : "—"}
                </li>
              );
            })}
          </ul>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* The decision: exactly which strategy produced it, and why. */}
            <section aria-labelledby="multi-decision" className="min-w-0 rounded-xl border border-line px-4 py-3">
              <Heading id="multi-decision">{m.verdictTitle}</Heading>
              <p className={cn("mt-1 text-2xl font-extrabold", verdictTone)}>{m.verdict[d.verdict]}</p>
              {d.selected && (
                <p className="mt-1 text-xs">
                  <span className="text-fg-3">{m.signal}: </span>
                  <SetupLine s={d.selected} />
                  <span className="text-fg-3"> · {m.regime[d.selected.regime]} · {fmtUtcTime(d.selected.triggeredAt)}</span>
                  {full?.decision.quality && (
                    <span className="ml-1 inline-flex items-center gap-1 rounded bg-raised px-1.5 text-2xs text-fg-2">
                      {m.tier(full.decision.quality.tier)}
                      <InfoTip term={m.tier(full.decision.quality.tier)}>{`${m.tierNote} ${full.decision.quality.notes.join("; ")}.`}</InfoTip>
                    </span>
                  )}
                </p>
              )}
              {full?.decision.selected ? (
                <dl className="num mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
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
                <LockedNote text={m.levelsPremium} />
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
              <p className={cn("mt-3 flex items-start gap-1.5 text-2xs", guard.blocked ? "text-risk" : "text-fg-3")}>
                {guard.blocked ? <ShieldAlert aria-hidden className="mt-px size-3.5 shrink-0" /> : <ShieldCheck aria-hidden className="mt-px size-3.5 shrink-0" />}
                <span>
                  <span className="font-semibold">{m.guardTitle}: </span>
                  {guard.blocked ? `${m.guardBlocked} (${guard.reason})` : full ? m.guardOk(full.guard.todayR.toFixed(1), full.guard.lossStreak) : "OK"}
                </span>
              </p>
            </section>

            {/* The engine's open signals: CONFIRMED, with their management state. */}
            <section aria-labelledby="multi-open" className="min-w-0 rounded-xl border border-line px-4 py-3">
              <Heading id="multi-open">
                {m.openSignals} ({trackedCount})
              </Heading>
              {full ? (
                full.tracked.length === 0 ? (
                  <p className="mt-2 text-xs text-fg-3">{m.noOpen}</p>
                ) : (
                  <ul className="mt-2 space-y-3 text-xs">
                    {full.tracked.map((tr) => (
                      <li key={tr.setup.id} className="border-t border-line pt-2 first:border-t-0 first:pt-0">
                        <SetupLine s={tr.setup} />
                        <p className="num mt-1 text-fg-2">
                          {m.entry} {fmtLevel(tr.setup.entry)} · {m.stop} {fmtLevel(tr.setup.stopLoss)} · {m.target} {fmtLevel(tr.setup.takeProfit)}
                        </p>
                        <p className="num mt-0.5 text-fg-3">
                          <span className={tr.currentR >= 0 ? "text-bull" : "text-bear"}>{m.nowR(tr.currentR.toFixed(2))}</span> · {m.maxR(tr.maxR.toFixed(2))}
                          {tr.trailStop !== null && <> · {m.trail(fmtLevel(tr.trailStop))}</>}
                        </p>
                        {tr.stop !== undefined && tr.phase && tr.phase !== "initial" && (
                          <p className="num mt-0.5 text-fg-2">{m.mgmtStop(fmtLevel(tr.stop), m.mgmtPhase[tr.phase])}</p>
                        )}
                        {tr.breakEven && !tr.phase && <p className="mt-0.5 text-bull">{m.breakEven}</p>}
                        {tr.advice && (
                          <p className="mt-0.5 font-semibold text-risk">
                            {m.mgmtAdvice}: <span className="font-normal">{tr.advice}</span>
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                <LockedNote text={m.levelsPremium} />
              )}
              {full && full.decision.supporting.length > 0 && (
                <div className="mt-3">
                  <p className="text-2xs text-fg-3">{m.otherSetups}</p>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {full.decision.supporting.map((s) => (
                      <li key={s.id}>
                        <SetupLine s={s} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>

          {/* PRE-SIGNALS: developing, NOT confirmed, never a BUY or SELL by themselves. */}
          <section aria-labelledby="multi-watch" className="rounded-xl border border-dashed border-line-strong px-4 py-3">
            <Heading id="multi-watch">
              <span className="inline-flex items-center gap-1.5">
                <Eye aria-hidden className="size-3.5" />
                {m.watch.title} ({multi.watchlist.length})
              </span>
            </Heading>
            <p className="mt-1 text-2xs text-fg-3">{m.watch.notATrade}</p>
            {multi.watchlist.length === 0 ? (
              <p className="mt-2 text-xs text-fg-3">{m.watch.none}</p>
            ) : (
              <ul className="mt-2 space-y-2.5 text-xs">
                {multi.watchlist.slice(0, 8).map((e) => (
                  <WatchItem key={e.id} e={e} full={!!full} />
                ))}
              </ul>
            )}
            {!full && multi.watchlist.length > 0 && <LockedNote text={m.watch.locked} />}
          </section>

          {/* Modules: active / inactive / off. */}
          <section aria-labelledby="multi-modules">
            <Heading id="multi-modules">{m.modules}</Heading>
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
                    {mod.note}
                    {!primaryEngine && <> · {mod.alerts ? m.alertsOn : m.alertsOff}</>}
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
              <LockedNote text={t.tier.lockedBreakdown} />
            )}
          </details>

          <PerformanceTable primary={primaryEngine} />
        </div>
      )}
    </Panel>
  );
}

function WatchItem({ e, full }: { e: EarlySetup | PreviewMultiState["watchlist"][number]; full: boolean }) {
  const { t } = useI18n();
  const w = t.multi.watch;
  const side = e.side === null ? w.bothSides : e.side === "long" ? w.buySide : w.sellSide;
  const detail = full && "trigger" in e ? e : null;
  return (
    <li className="border-t border-line pt-2 first:border-t-0 first:pt-0">
      <p className="flex flex-wrap items-center gap-1.5">
        <span
          className={cn(
            "rounded px-1.5 text-2xs font-semibold",
            e.status === "confirmed" ? "bg-bull/15 text-bull" : e.status === "invalidated" ? "bg-raised text-fg-3 line-through" : "bg-info/10 text-info",
          )}
        >
          {w.status[e.status]}
        </span>
        <span className="font-medium text-fg">{w.kind[e.kind]}</span>
        <span className="text-fg-3">
          · {side} · {e.tf} · {t.multi.regime[e.regime]} · {w.since} {fmtUtcTime(e.since)}
        </span>
      </p>
      {detail && (
        <>
          {detail.evidence.map((x) => (
            <p key={x} className="mt-0.5 text-fg-2">
              • {x}
            </p>
          ))}
          <p className="mt-0.5 text-fg-3">
            <span className="text-fg-2">{w.confirms}:</span> {detail.trigger}
          </p>
          <p className="text-fg-3">
            <span className="text-fg-2">{w.cancels}:</span> {detail.invalidation}
          </p>
        </>
      )}
    </li>
  );
}

/** The MT5 out-of-sample backtest summary (lib/signal/multi/performance.json, from npm run backtest:mt5). */
function PerformanceTable({ primary }: { primary: boolean }) {
  const { t } = useI18n();
  const m = t.multi;
  if (!PERF.original || !PERF.multi || !PERF.period) {
    return (
      <p className="text-xs text-fg-3">
        <span className="font-semibold text-fg-2">{m.performance}: </span>
        {m.noPerformance}
      </p>
    );
  }
  const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
  const n2 = (v: number | null) => (v === null ? "—" : v.toFixed(2));
  const rows: [string, Perf][] = [
    [m.perfOriginal, PERF.original],
    [m.perfMulti, PERF.multi],
    ...(Object.entries(PERF.byStrategy ?? {}) as [StrategyId, Perf][]).map(([id, p]): [string, Perf] => [`· ${MODULE_LABEL[id] ?? id}`, p]),
  ];
  return (
    <section aria-labelledby="multi-perf">
      <Heading id="multi-perf">{m.perfTitle}</Heading>
      <p className="mt-1 text-2xs text-fg-3">{m.perfPeriod(PERF.period.holdoutFrom, PERF.period.to, PERF.source ?? "")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="num w-full min-w-[22rem] text-xs">
          <thead className="text-2xs text-fg-3">
            <tr className="text-left">
              <th scope="col" className="py-1 pr-2 font-normal">{m.perfCols.system}</th>
              <th scope="col" className="py-1 pr-2 text-right font-normal">{m.perfCols.trades}</th>
              <th scope="col" className="py-1 pr-2 text-right font-normal">{m.perfCols.win}</th>
              <th scope="col" className="py-1 pr-2 text-right font-normal">{m.perfCols.pf}</th>
              <th scope="col" className="py-1 text-right font-normal">{m.perfCols.exp}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, p]) => (
              <tr key={label} className="border-t border-line">
                <th scope="row" className="py-1 pr-2 text-left font-normal text-fg-2">{label}</th>
                <td className="py-1 pr-2 text-right text-fg-2">{p.trades}</td>
                <td className="py-1 pr-2 text-right text-fg-2">{pct(p.winRate)}</td>
                <td className="py-1 pr-2 text-right text-fg-2">{n2(p.profitFactor)}</td>
                <td className={cn("py-1 text-right", (p.expectancy ?? 0) > 0 ? "text-bull" : (p.expectancy ?? 0) < 0 ? "text-bear" : "text-fg-2")}>{n2(p.expectancy)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={cn("mt-2 text-xs", PERF.passed ? "text-bull" : "text-risk")}>{PERF.passed ? m.perfPassed : primary ? m.perfFailedPrimary : m.perfFailed}</p>
    </section>
  );
}

const MODULE_LABEL: Record<StrategyId, string> = {
  "strict-trend": "Strict Trend",
  fvg: "Fair Value Gap",
  "liquidity-sweep": "Liquidity Sweep",
  "asian-range": "Asian Range Breakout",
  "mean-reversion": "Mean Reversion",
  "volatility-expansion": "Volatility Expansion",
};
