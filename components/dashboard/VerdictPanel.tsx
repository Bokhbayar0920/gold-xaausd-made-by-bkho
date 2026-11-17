"use client";

import { Crosshair, Lock, OctagonX, ShieldAlert, Target, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { LockedOverlay } from "@/components/auth/LockedOverlay";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtPct, fmtSigned, fmtUtcTime } from "@/lib/format";
import type { Dict } from "@/lib/i18n/dictionary";
import type { TradingMode } from "@/lib/signal/modes";
import type { EngineMode, MultiState, PreviewMultiState } from "@/lib/signal/multi/types";
import { STRICT_PATTERNS, type ActiveSetup, type PreviewSetupState, type SetupGate, type SetupInfo, type SetupState } from "@/lib/signal/setups/types";
import { DEFAULT_STRATEGY, type Strategy } from "@/lib/signal/strategy";
import type { PositionSizing } from "@/lib/types";
import { ConfidenceBadge } from "./trade-cards";

interface VerdictPanelProps {
  /** The setup engine's answer for the current mode (full or signed-out preview). */
  setups: SetupState | PreviewSetupState;
  /** The engine's current setup with its levels (signed in): the highest timeframe's running setup. */
  setup: ActiveSetup | null;
  /** Live price, for each level's distance. */
  price: number;
  asOf: string;
  mode: TradingMode;
  /** Which engine the setups on screen came from: Multi-Strategy, Strict Trend (default) or Active / Range. */
  strategy?: Strategy;
  /** The server's primary engine. */
  engine?: EngineMode;
  /** The multi-strategy state (its reasons and pre-signals explain a WAIT in the multi view). */
  multi?: MultiState | PreviewMultiState;
  /** Lot size for the setup's stop distance, when the user entered a balance. */
  sizing?: PositionSizing;
  /** Plain-language advice under the call (the Beginner Tip). */
  advisor?: React.ReactNode;
  className?: string;
}

/**
 * The decision, from the setup engine (lib/signal/setups), as the server sends it on every refresh:
 *   - A setup is running: Buy or Sell with exactly one entry, stop loss and take profit (the
 *     highest timeframe's; every other running setup is in Active trades). Nothing is pinned on
 *     the device: a newer setup shows as soon as the engine reports it.
 *   - Otherwise "Саармаг (Хүлээх)" / "Neutral (Wait)": no levels at all, and what
 *     was checked on each timeframe.
 */
export function VerdictPanel({ setups, setup, price, asOf, mode, strategy = DEFAULT_STRATEGY, engine = "legacy", multi, sizing, advisor, className }: VerdictPanelProps) {
  const { t } = useI18n();
  const v = t.verdict;
  const d = t.decision;
  // Signed in: the server's setup with levels. Signed out: the same setup, without levels.
  const shown: SetupInfo | null = setup ?? (setups.setup && !("levels" in setups.setup) ? setups.setup : null);
  const long = shown?.side === "long";

  return (
    <Panel
      id="verdict"
      title={v.title}
      meta={
        <>
          {strategy === "range" && (
            <span className="rounded border border-risk/40 bg-risk/10 px-1.5 py-0.5 text-2xs font-semibold text-risk">{t.strategy.name.range}</span>
          )}
          {strategy === "multi" && (
            <span className="inline-flex items-center gap-1">
              <span
                className={cn(
                  "rounded border px-1.5 py-0.5 text-2xs font-semibold uppercase",
                  engine === "multi" ? "border-bull/40 bg-bull/10 text-bull" : "border-line-strong text-fg-2",
                )}
              >
                {engine === "multi" ? `${t.multi.engineLabel}: ${t.multi.engineName.multi}` : t.strategy.name.multi}
              </span>
              <InfoTip term={t.strategy.name.multi}>{t.strategy.multiNote(engine === "multi")}</InfoTip>
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            {t.mode.name[mode]}
            <InfoTip term={t.mode.name[mode]}>{t.mode.tip[mode]}</InfoTip>
          </span>
          <span>{v.updated(fmtUtcTime(asOf))}</span>
        </>
      }
      className={className}
    >
      {strategy === "multi" && engine !== "multi" && (
        <p role="note" className="mb-3 flex items-start gap-2 rounded-lg border border-risk/40 bg-risk/10 px-3 py-2 text-xs leading-snug text-fg">
          <ShieldAlert aria-hidden className="mt-px size-3.5 shrink-0 text-risk" />
          <span>{t.multi.paperBanner}</span>
        </p>
      )}
      <p
        className={cn(
          "font-extrabold tracking-[-0.035em]",
          shown ? "text-6xl leading-[0.9]" : "text-4xl leading-none text-fg sm:text-5xl",
          shown && (long ? "text-bull" : "text-bear"),
        )}
        style={{ fontStretch: "125%" }}
      >
        {shown ? d.side(long) : d.wait}
      </p>

      {shown ? (
        <>
          <div className="mt-3 text-sm">
            <p className="font-semibold text-fg">
              {d.pattern[shown.pattern](long)} <span className="font-normal text-fg-3">· {d.source[shown.pattern]}</span>
            </p>
            <p className="mt-0.5 text-xs text-fg-3">
              {setup?.multi && !STRICT_PATTERNS.includes(shown.pattern)
                ? t.multi.triggeredLine(shown.tf, t.multi.regime[setup.multi.regime], fmtUtcTime(shown.triggeredAt))
                : (shown.pattern === "range-bounce" ? t.range.triggered : d.triggered)(shown.tf, shown.directionTf, fmtUtcTime(shown.triggeredAt))}
            </p>
            {setup?.multi && <MultiDetail detail={setup.multi} t={t} />}
          </div>

          {advisor && <div className="mt-5">{advisor}</div>}

          {setup ? (
            <SetupCard setup={setup} price={price} sizing={sizing} t={t} />
          ) : (
            <LockedOverlay className="mt-5">
              <SetupPlaceholder t={t} />
            </LockedOverlay>
          )}
        </>
      ) : (
        strategy === "multi" ? (
          <MultiWait multi={multi} t={t} />
        ) : (
          <WaitState gates={setups.gates} locked={"gatesLocked" in setups && !!setups.gatesLocked} range={strategy === "range"} t={t} />
        )
      )}
    </Panel>
  );
}

/** The multi-regime engine's signal: its regime, quality tier, why, and how the trade is doing. */
function MultiDetail({ detail, t }: { detail: NonNullable<ActiveSetup["multi"]>; t: Dict }) {
  const m = t.multi;
  return (
    <div className="mt-2 space-y-1 text-xs">
      <p className="flex flex-wrap items-center gap-1.5 text-fg-3">
        <span>{detail.name}</span>
        <span className="rounded bg-raised px-1.5 text-2xs text-fg-2">{m.tier(detail.quality)}</span>
        <InfoTip term={m.tier(detail.quality)}>{m.tierNote}</InfoTip>
        {detail.regimeConfidence && (
          <span>
            · {m.confidence}: {m.confLevel[detail.regimeConfidence]}
          </span>
        )}
      </p>
      <p className="text-fg-2">{detail.explanation}</p>
      {detail.confirmations.length > 0 && (
        <ul className="space-y-0.5 text-fg-3">
          {detail.confirmations.slice(0, 4).map((c) => (
            <li key={c}>• {c}</li>
          ))}
        </ul>
      )}
      {detail.state && (
        <p className="num text-fg-3">
          <span className={detail.state.currentR >= 0 ? "text-bull" : "text-bear"}>{m.nowR(detail.state.currentR.toFixed(2))}</span> · {m.maxR(detail.state.maxR.toFixed(2))}
          {detail.state.breakEven && <span className="text-bull"> · {m.breakEven}</span>}
          {detail.state.trailStop !== null && <> · {m.trail(fmtLevel(detail.state.trailStop))}</>}
        </p>
      )}
      {detail.state?.stop !== undefined && detail.state.phase && detail.state.phase !== "initial" && (
        <p className="num text-fg-2">{m.mgmtStop(fmtLevel(detail.state.stop), m.mgmtPhase[detail.state.phase])}</p>
      )}
      {detail.state?.advice && (
        <p className="font-semibold text-risk">
          {m.mgmtAdvice}: <span className="font-normal">{detail.state.advice}</span>
        </p>
      )}
    </div>
  );
}

/** Multi-strategy WAIT: why (the decision's reasons, the risk guard) and what's developing. */
function MultiWait({ multi, t }: { multi?: MultiState | PreviewMultiState; t: Dict }) {
  const m = t.multi;
  const reasons = multi?.decision.reasons ?? [];
  const pre = multi?.watchlist.filter((e) => e.status === "early").length ?? 0;
  return (
    <section aria-labelledby="multi-wait-title" aria-live="polite" className="mt-5 rounded-xl border border-info/30 bg-info/10 px-4 py-3.5">
      <h3 id="multi-wait-title" className="flex items-center gap-2 text-sm font-semibold text-info">
        <ShieldAlert aria-hidden className="size-4 shrink-0" />
        {m.waitHeadline}
      </h3>
      <p className="mt-1.5 text-sm leading-relaxed text-fg">{multi?.status === "unavailable" ? m.unavailable : m.waitBody}</p>
      {multi?.guard.blocked && (
        <p className="mt-2 text-xs text-risk">
          {m.guardTitle}: {m.guardBlocked} ({multi.guard.reason})
        </p>
      )}
      {reasons.length > 0 && <p className="mt-2 text-xs text-fg-3">{reasons.join(" ")}</p>}
      {pre > 0 && <p className="mt-2 text-xs text-fg-2">{m.preSignals(pre)}</p>}
    </section>
  );
}

/** No setup: no levels, protect capital, and what each timeframe showed. */
function WaitState({ gates, locked, range, t }: { gates: SetupGate[]; locked: boolean; range: boolean; t: Dict }) {
  const d = t.decision;
  const r = t.range;
  return (
    <>
      <section
        aria-labelledby="wait-title"
        // Announce the switch to Wait when a setup ends.
        aria-live="polite"
        className="mt-5 rounded-xl border border-info/30 bg-info/10 px-4 py-3.5"
      >
        <h3 id="wait-title" className="flex items-center gap-2 text-sm font-semibold text-info">
          <ShieldAlert aria-hidden className="size-4 shrink-0" />
          {range ? r.waitHeadline : d.waitHeadline}
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-fg">{range ? r.waitBody : d.waitBody}</p>
      </section>

      {locked ? (
        // Free: the server didn't send the per-timeframe readings (they're Premium).
        <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-line px-3 py-2.5 text-xs text-fg-3">
          <Lock aria-hidden className="size-3.5 shrink-0" />
          {t.tier.lockedBreakdown}
          <Link href="/pricing" className="text-fg-2 underline-offset-2 hover:text-fg hover:underline">
            {t.tier.seePlans}
          </Link>
        </p>
      ) : (
      <section aria-labelledby="gates-title" className="mt-4">
        <h3 id="gates-title" className="text-xs font-semibold tracking-wide text-fg-2 uppercase">
          {d.gatesTitle}
        </h3>
        <ul className="mt-2 divide-y divide-line rounded-lg border border-line text-sm">
          {gates.map((g) => (
            <li key={g.tf} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2">
              <span className="text-fg-2">{d.gateChart(g.tf, g.directionTf)}</span>
              {g.data && range ? (
                <span className="num text-xs text-fg-3">
                  {g.range ? (
                    <span className="font-semibold text-fg-2">
                      {g.range.support !== null && g.range.resistance !== null
                        ? r.gateRange(fmtLevel(g.range.support), fmtLevel(g.range.resistance), g.range.supportTouches, g.range.resistanceTouches)
                        : r.gateRangeHidden(g.range.supportTouches, g.range.resistanceTouches)}
                    </span>
                  ) : (
                    <span className="font-semibold text-fg-2">{r.gateNoRange}</span>
                  )}
                  {" · "}
                  <span className={cn(g.tradeAdx !== null && g.tradeAdx < 20 ? "text-bull" : "text-fg-3")}>
                    {r.gateAdx(g.tradeAdx === null ? "—" : g.tradeAdx.toFixed(0))}
                  </span>
                </span>
              ) : g.data ? (
                <span className="num text-xs text-fg-3">
                  <span className={cn("font-semibold", g.trend === "up" ? "text-bull" : g.trend === "down" ? "text-bear" : "text-fg-2")}>
                    {d.gateTrend[g.trend]}
                  </span>
                  {" · "}
                  {d.gateAdx(g.adx === null ? "—" : g.adx.toFixed(0), g.adxRising)}
                  {" · "}
                  {d.gateTradeAdx(g.tradeAdx === null ? "—" : g.tradeAdx.toFixed(0))}
                </span>
              ) : (
                <span className="text-xs text-risk">{d.noData}</span>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs leading-relaxed text-fg-3">{range ? r.rule : d.rule}</p>
      </section>
      )}
    </>
  );
}

/** The setup: entry, stop loss, take profit, reward to risk and the lot size. */
function SetupCard({ setup, price, sizing, t }: { setup: ActiveSetup; price: number; sizing?: PositionSizing; t: Dict }) {
  const d = t.decision;
  const v = t.verdict;
  const long = setup.side === "long";
  const rows: { key: string; label: string; tip?: string; value: number; Icon: LucideIcon; tone: string }[] = [
    { key: "tp", label: d.takeProfit, tip: t.tip.takeProfit, value: setup.levels.takeProfit, Icon: Target, tone: "text-bull" },
    { key: "entry", label: d.entry, value: setup.levels.entry, Icon: Crosshair, tone: long ? "text-bull" : "text-bear" },
    { key: "sl", label: d.stopLoss, tip: t.tip.stopLoss, value: setup.levels.stopLoss, Icon: OctagonX, tone: "text-bear" },
  ];
  // Highest price first, like the chart: a long's target is on top, a short's at the bottom.
  rows.sort((a, b) => b.value - a.value);

  return (
    <section
      aria-labelledby="setup-title"
      className={cn("mt-5 overflow-hidden rounded-xl border bg-raised/40", long ? "border-bull/35" : "border-bear/35")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3.5">
        <h3 id="setup-title" className="text-xs font-semibold tracking-wide text-fg-2 uppercase">
          {d.setupTitle}
        </h3>
        <span className="flex flex-wrap items-center gap-1.5">
          {setup.confidence && <ConfidenceBadge confidence={setup.confidence} />}
          <span className="num rounded bg-bull/15 px-1.5 py-0.5 text-2xs font-semibold text-bull">
            {d.rr} {setup.levels.rewardToRisk.toFixed(1)} : 1
          </span>
        </span>
      </div>

      <table className="mt-2 w-full text-sm">
        <caption className="sr-only">{d.setupTitle}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">{v.level}</th>
            <th scope="col">{v.price}</th>
            <th scope="col">{v.fromMarket}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const diff = r.value - price;
            return (
              <tr key={r.key} className="border-t border-line">
                <th scope="row" className="py-2.5 pl-4 text-left font-normal">
                  <span className="flex items-center gap-2 whitespace-nowrap text-fg-2">
                    <r.Icon aria-hidden className={cn("size-3.5 shrink-0", r.tone)} />
                    {r.label}
                    {r.tip && <InfoTip term={r.label}>{r.tip}</InfoTip>}
                  </span>
                </th>
                <td className="num py-2.5 pr-4 text-right text-base font-semibold text-fg sm:pr-2">{fmtLevel(r.value)}</td>
                <td className="num hidden py-2.5 pr-4 text-right text-xs text-fg-3 sm:table-cell">
                  {fmtSigned(diff)} ({fmtPct((diff / price) * 100)})
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {sizing && (
        <p className={cn("border-t border-line px-4 py-2.5 text-sm", sizing.highRisk ? "text-bear" : "text-fg")}>
          <span className="num font-semibold">{d.lots(sizing.lots.toFixed(2))}</span>
        </p>
      )}

      {/* The set-and-forget rule, next to the levels it applies to */}
      <p role="note" className="flex items-start gap-2 border-t border-risk/30 bg-risk/10 px-4 py-3 text-sm leading-snug text-fg">
        <span aria-hidden>🔒</span>
        <span>{d.lock}</span>
      </p>
    </section>
  );
}

/** Shape of the setup for the locked (signed-out) view. Holds no real numbers. */
function SetupPlaceholder({ t }: { t: Dict }) {
  const d = t.decision;
  const rows: [string, LucideIcon, string][] = [
    [d.takeProfit, Target, "text-bull"],
    [d.entry, Crosshair, "text-fg-2"],
    [d.stopLoss, OctagonX, "text-bear"],
  ];
  return (
    <div className="text-sm">
      {rows.map(([label, Icon, tone]) => (
        <div key={label} className="flex items-center justify-between border-t border-line py-2.5">
          <span className="flex items-center gap-2 text-fg-2">
            <Icon aria-hidden className={cn("size-3.5", tone)} />
            {label}
          </span>
          <span className="num text-fg">0,000.00</span>
        </div>
      ))}
      <p className="pt-2 text-xs text-fg-3">{d.signIn}</p>
    </div>
  );
}
