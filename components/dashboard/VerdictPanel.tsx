"use client";

import {
  CircleCheck,
  Clock,
  Scale,
  Crosshair,
  OctagonX,
  Radio,
  Target,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { LockedOverlay } from "@/components/auth/LockedOverlay";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { EntryZoneCard } from "./EntryZoneCard";
import type { TradingMode } from "@/lib/signal/modes";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtPct, fmtPrice, fmtSigned, fmtUtcTime } from "@/lib/format";
import { planStatus, type PlanStatus } from "@/lib/risk";
import type { PreviewSignal } from "@/lib/market-api";
import type { Dict } from "@/lib/i18n/dictionary";
import type { PlanPoint, Recommendation, TradePlan } from "@/lib/types";

/* The five-step call, read as a diverging scale: red, neutral, green. */
const SCALE: { key: Recommendation; idle: string; active: string }[] = [
  { key: "strong_sell", idle: "bg-bear/40", active: "bg-bear" },
  { key: "sell", idle: "bg-bear/20", active: "bg-bear" },
  { key: "hold", idle: "bg-fg-3/30", active: "bg-fg-2" },
  { key: "buy", idle: "bg-bull/20", active: "bg-bull" },
  { key: "strong_buy", idle: "bg-bull/40", active: "bg-bull" },
];

const WORD_TONE: Record<Recommendation, string> = {
  strong_sell: "text-bear",
  sell: "text-bear",
  hold: "text-fg",
  buy: "text-bull",
  strong_buy: "text-bull",
};

const STATUS: Record<PlanStatus, { Icon: LucideIcon; tone: string }> = {
  watching: { Icon: Scale, tone: "text-fg-2" },
  waiting: { Icon: Clock, tone: "text-risk" },
  "in-zone": { Icon: CircleCheck, tone: "text-bull" },
  "past-zone": { Icon: TriangleAlert, tone: "text-risk" },
  invalidated: { Icon: OctagonX, tone: "text-bear" },
  "target-hit": { Icon: Target, tone: "text-fg-2" },
};

/** Bullet marker colour: what costs money is red or amber, what pays is green. */
const POINT_TONE: Partial<Record<PlanPoint["kind"], string>> = {
  stop: "bg-bear",
  "trade-now": "bg-risk",
  target: "bg-bull",
  "wait-zone": "bg-bull",
  event: "bg-risk",
};

interface LadderRow {
  key: string;
  label: string;
  tip?: React.ReactNode;
  sortPrice: number;
  display: string;
  Icon: LucideIcon;
  tone: string;
  live?: boolean;
}

type PublicPlan = PreviewSignal["plan"];
const hasLevels = (plan: TradePlan | PublicPlan): plan is TradePlan => "entryZone" in plan;

interface VerdictPanelProps {
  /** Full plan for signed-in users; levels are absent from the preview plan. */
  plan: TradePlan | PublicPlan;
  price: number;
  asOf: string;
  /** "futures" until a live trade lets the server shift levels onto spot. */
  priceBasis: "spot" | "futures";
  /** Rendered under the levels for signed-in users (the Trade now button). */
  action?: React.ReactNode;
  /** The trading mode these levels were built for. */
  mode: TradingMode;
  /** Plain-language advice, shown right under the verdict scale (the Beginner Tip). */
  advisor?: React.ReactNode;
  className?: string;
}

export function VerdictPanel({ plan, price, asOf, priceBasis, action, advisor, mode, className }: VerdictPanelProps) {
  const { t } = useI18n();
  const v = t.verdict;
  const label = t.rec[plan.recommendation];
  const long = plan.direction === "long";
  // Responses from before `brief` existed fall back to the server's English text.
  const points = plan.brief?.points ?? [];
  const headline = plan.brief ? v.headline(plan.brief.stage, plan.recommendation, long) : plan.headline;
  const stage = plan.brief?.stage;
  const showBullets = !plan.analysis || stage === "split" || stage === "preview";

  return (
    <Panel
      id="verdict"
      title={v.title}
      meta={
        <>
          <span className="inline-flex items-center gap-1">
            {v.timeframe(mode, plan.analysis?.technical.entryTf ?? "H1", "holdHours" in plan ? plan.holdHours : undefined)}
            <InfoTip term={t.mode.name[mode]}>{t.mode.tip[mode]}</InfoTip>
          </span>
          <span>{v.updated(fmtUtcTime(asOf))}</span>
        </>
      }
      className={className}
    >
      {/* The call */}
      <div className="flex items-end justify-between gap-4">
        <p
          className={cn("text-6xl leading-[0.9] font-extrabold tracking-[-0.035em]", WORD_TONE[plan.recommendation])}
          style={{ fontStretch: "125%" }}
        >
          {label}
        </p>
        <div className="text-right">
          <p className="num text-2xl leading-none text-fg">
            {plan.conviction}
            <span className="text-sm text-fg-3">/100</span>
          </p>
          <p className="mt-1 inline-flex items-center gap-1 text-xs text-fg-3">
            {v.conviction}
            <InfoTip term={v.conviction}>{t.tip.conviction}</InfoTip>
          </p>
        </div>
      </div>

      <ol className="mt-5 grid grid-cols-5 gap-0.5" aria-label={v.scaleLabel}>
        {SCALE.map((s) => {
          const active = s.key === plan.recommendation;
          return (
            <li key={s.key} aria-current={active ? "true" : undefined}>
              <div className={cn("h-1.5 rounded-[2px]", active ? s.active : s.idle)} />
              <p className={cn("mt-1.5 text-2xs", active ? "font-semibold text-fg" : "text-fg-3")}>{t.rec[s.key]}</p>
            </li>
          );
        })}
      </ol>

      {advisor && <div className="mt-5">{advisor}</div>}

      {/* The why. With the agents' analysis, the entry-zone card below explains a Buy or Sell;
          the bullets stay for Hold (both sides' watch levels) and signed-out previews. */}
      <div className="mt-5 max-w-prose">
        <p className="text-base font-semibold text-fg">{headline}</p>
        {showBullets && points.length > 0 ? (
          <ul className="mt-2 space-y-1.5 text-sm leading-snug text-fg-2">
            {points.map((p, i) => (
              <li key={i} className="flex gap-2.5">
                <span
                  aria-hidden
                  className={cn("mt-[0.45rem] size-1.5 shrink-0 rounded-full", POINT_TONE[p.kind] ?? "bg-fg-3")}
                />
                <span>{v.point(p)}</span>
              </li>
            ))}
          </ul>
        ) : !plan.analysis ? (
          <p className="mt-1 text-sm leading-relaxed text-fg-2">{plan.rationale}</p>
        ) : null}
      </div>

      {plan.analysis && <EntryZoneCard plan={plan} price={price} mode={mode} className="mt-4" />}

      {hasLevels(plan) ? (
        <>
          <PlanLevels plan={plan} price={price} t={t} />
          {action}
          <p className="mt-3 text-xs text-fg-3">
            {v.recalc}
            {priceBasis === "futures" && v.futuresNote}
          </p>
        </>
      ) : (
        <LockedOverlay className="mt-5">
          <LadderPlaceholder t={v} />
        </LockedOverlay>
      )}
    </Panel>
  );
}

/** Live status line and the price ladder. Only rendered when the server sent levels. */
function PlanLevels({ plan, price, t }: { plan: TradePlan; price: number; t: Dict }) {
  const v = t.verdict;
  const statusKey = planStatus(price, plan);
  const status = STATUS[statusKey];
  const isLong = plan.direction === "long";
  // Distance still to travel before price reaches the zone.
  const toZone = isLong ? price - plan.entryZone.high : plan.entryZone.low - price;
  // The entry-zone card shows the live status; older responses without it keep this line.
  const showStatus = !plan.analysis;

  // The trade plan as a price ladder, highest first, with the live market slotted in.
  const rows: LadderRow[] = [
    { key: "tp2", label: v.takeProfit2, sortPrice: plan.takeProfit[1], display: fmtLevel(plan.takeProfit[1]), Icon: Target, tone: "text-bull" },
    {
      key: "tp1",
      label: v.takeProfit1,
      tip: <InfoTip term={v.takeProfit1}>{t.tip.takeProfit}</InfoTip>,
      sortPrice: plan.takeProfit[0],
      display: fmtLevel(plan.takeProfit[0]),
      Icon: Target,
      tone: "text-bull",
    },
    { key: "mkt", label: v.market, sortPrice: price, display: fmtPrice(price), Icon: Radio, tone: "text-fg", live: true },
    {
      key: "entry",
      label: v.entryZone,
      tip: <InfoTip term={v.entryZone}>{t.tip.entryZone}</InfoTip>,
      sortPrice: plan.entryZone.high,
      display: `${fmtLevel(plan.entryZone.low)}–${fmtLevel(plan.entryZone.high)}`,
      Icon: Crosshair,
      tone: "text-bull",
    },
    {
      key: "sl",
      label: v.stopLoss,
      tip: <InfoTip term={v.stopLoss}>{t.tip.stopLoss}</InfoTip>,
      sortPrice: plan.stopLoss,
      display: fmtLevel(plan.stopLoss),
      Icon: OctagonX,
      tone: "text-bear",
    },
  ];
  rows.sort((a, b) => b.sortPrice - a.sortPrice);

  return (
    <>
      {showStatus && (
        <p className={cn("mt-4 flex items-center gap-2 text-sm", status.tone)}>
          <status.Icon aria-hidden className="size-4 shrink-0" />
          <span>
            {v.status[statusKey](isLong)}
            {statusKey === "waiting" && (
              <span className="text-fg-2">
                , <span className="num">{toZone.toFixed(2)}</span> {v.toGo}
              </span>
            )}
          </span>
        </p>
      )}

      <table className="mt-5 w-full text-sm">
        <caption className="sr-only">{v.levelsCaption}</caption>
        <thead>
          <tr className="text-left text-2xs text-fg-3">
            <th scope="col" className="pb-2 font-normal">{v.level}</th>
            <th scope="col" className="pb-2 text-right font-normal">{v.price}</th>
            <th scope="col" className="hidden pb-2 text-right font-normal sm:table-cell">{v.fromMarket}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const diff = r.sortPrice - price;
            return (
              <tr key={r.key} className={cn("border-t border-line", r.live && "bg-raised")}>
                <th scope="row" className="py-2.5 pl-0 text-left font-normal">
                  <span className={cn("flex items-center gap-2 whitespace-nowrap", r.live ? "pl-2 font-medium text-fg" : "text-fg-2")}>
                    <r.Icon aria-hidden className={cn("size-3.5 shrink-0", r.tone)} />
                    {r.label}
                    {r.tip}
                  </span>
                </th>
                <td className={cn("num py-2.5 text-right text-fg", r.live && "pr-2 sm:pr-0")}>{r.display}</td>
                <td className={cn("num hidden py-2.5 text-right text-xs text-fg-3 sm:table-cell", r.live && "pr-2")}>
                  {r.live ? v.live : `${fmtSigned(diff)} (${fmtPct((diff / price) * 100)})`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

/** Shape of the ladder for the locked view. Holds no real numbers. */
function LadderPlaceholder({ t }: { t: Dict["verdict"] }) {
  const rows: [string, LucideIcon, string][] = [
    [t.takeProfit2, Target, "text-bull"],
    [t.takeProfit1, Target, "text-bull"],
    [t.entryZone, Crosshair, "text-bull"],
    [t.stopLoss, OctagonX, "text-bear"],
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
    </div>
  );
}
