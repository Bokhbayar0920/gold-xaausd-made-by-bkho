"use client";

import { CircleCheck, Crosshair, OctagonX, ShieldAlert, Target, type LucideIcon } from "lucide-react";
import { LockedOverlay } from "@/components/auth/LockedOverlay";
import { useI18n } from "@/components/i18n/LanguageProvider";
import type { FinishedSetup, LockedSetup } from "@/hooks/useLockedSetup";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtPct, fmtSigned, fmtUtcTime } from "@/lib/format";
import type { Dict } from "@/lib/i18n/dictionary";
import type { TradingMode } from "@/lib/signal/modes";
import type { PreviewSetupState, SetupGate, SetupInfo, SetupState } from "@/lib/signal/setups/types";
import { DEFAULT_STRATEGY, type Strategy } from "@/lib/signal/strategy";
import type { PositionSizing } from "@/lib/types";
import { ConfidenceBadge } from "./trade-cards";

interface VerdictPanelProps {
  /** The setup engine's answer for the current mode (full or signed-out preview). */
  setups: SetupState | PreviewSetupState;
  /** The setup locked on this device (signed in), shown unchanged until its stop or target. */
  locked: LockedSetup | null;
  /** The last locked setup that ended, for a one-line result while waiting. */
  finished: FinishedSetup | null;
  /** Live price, for each level's distance. */
  price: number;
  asOf: string;
  mode: TradingMode;
  /** Which engine the setups on screen came from: Strict Trend (default) or Active / Range. */
  strategy?: Strategy;
  /** Lot size for the locked setup's stop distance, when the user entered a balance. */
  sizing?: PositionSizing;
  /** The Trade now button for the locked setup (signed-in owner). */
  action?: React.ReactNode;
  /** Plain-language advice under the call (the Beginner Tip). */
  advisor?: React.ReactNode;
  className?: string;
}

/**
 * The decision, from the setup engine (lib/signal/setups), strict "set and forget":
 *   - A setup is active: Buy or Sell with exactly one entry, stop loss and take
 *     profit, locked on this device until price reaches the stop or the target.
 *   - Otherwise "Саармаг (Хүлээх)" / "Neutral (Wait)": no levels at all, and what
 *     was checked on each timeframe.
 */
export function VerdictPanel({ setups, locked, finished, price, asOf, mode, strategy = DEFAULT_STRATEGY, sizing, action, advisor, className }: VerdictPanelProps) {
  const { t } = useI18n();
  const v = t.verdict;
  const d = t.decision;
  // Signed in: the locked setup decides. Signed out: the server's active setup, without levels.
  const shown: SetupInfo | null = locked ?? (setups.setup && !("levels" in setups.setup) ? setups.setup : null);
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
          <span className="inline-flex items-center gap-1">
            {t.mode.name[mode]}
            <InfoTip term={t.mode.name[mode]}>{t.mode.tip[mode]}</InfoTip>
          </span>
          <span>{v.updated(fmtUtcTime(asOf))}</span>
        </>
      }
      className={className}
    >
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
              {(shown.pattern === "range-bounce" ? t.range.triggered : d.triggered)(shown.tf, shown.directionTf, fmtUtcTime(shown.triggeredAt))}
            </p>
          </div>

          {advisor && <div className="mt-5">{advisor}</div>}

          {locked ? (
            <>
              <SetupCard setup={locked} price={price} sizing={sizing} t={t} />
              {action}
            </>
          ) : (
            <LockedOverlay className="mt-5">
              <SetupPlaceholder t={t} />
            </LockedOverlay>
          )}
        </>
      ) : (
        <WaitState gates={setups.gates} finished={finished} range={strategy === "range"} t={t} />
      )}
    </Panel>
  );
}

/** No setup: no levels, protect capital, and what each timeframe showed. */
function WaitState({ gates, finished, range, t }: { gates: SetupGate[]; finished: FinishedSetup | null; range: boolean; t: Dict }) {
  const d = t.decision;
  const r = t.range;
  return (
    <>
      {finished && (
        <p className={cn("mt-4 flex items-center gap-2 text-sm", finished.outcome === "target" ? "text-bull" : "text-bear")}>
          {finished.outcome === "target" ? <CircleCheck aria-hidden className="size-4" /> : <OctagonX aria-hidden className="size-4" />}
          {d.finished(finished.outcome === "target")}
        </p>
      )}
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
    </>
  );
}

/** The one locked setup: entry, stop loss, take profit, reward to risk, the lot size and the set-and-forget rule. */
function SetupCard({ setup, price, sizing, t }: { setup: LockedSetup; price: number; sizing?: PositionSizing; t: Dict }) {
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

      <p className="border-t border-line px-4 py-2.5 text-xs text-fg-3">{d.lockedNote}</p>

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
