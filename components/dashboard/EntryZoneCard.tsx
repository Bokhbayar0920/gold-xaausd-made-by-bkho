"use client";

/**
 * The target entry zone and the three agents' reasons for it.
 *
 *   Technical   what the zone is built on (swings, order blocks, liquidity sweeps)
 *   Fundamental whether the dollar, yields and upcoming releases support waiting
 *   Risk        reward to risk from the zone versus entering at today's price
 *
 * All text is built from the signal's `analysis` in the reader's language.
 * Signed-out visitors get the same reasoning without any price: the server
 * removes the zone, the source ranges and the dollar distances.
 */
import { BarChart3, Crosshair, Globe2, Lock, Scale, ShieldCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { useIsDesktop } from "@/hooks/useMediaQuery";
import { MobileCollapse } from "@/components/ui/MobileCollapse";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtUsd } from "@/lib/format";
import type { PreviewSignal } from "@/lib/market-api";
import { planStatus, type PlanStatus } from "@/lib/risk";
import { MODE_PROFILES, type TradingMode } from "@/lib/signal/modes";
import type { Dict } from "@/lib/i18n/dictionary";
import type { PositionSizing, TradePlan } from "@/lib/types";

type PublicPlan = PreviewSignal["plan"];
const hasLevels = (plan: TradePlan | PublicPlan): plan is TradePlan => "entryZone" in plan;

const STATUS_TONE: Record<PlanStatus, string> = {
  watching: "bg-fg-3/15 text-fg-2",
  waiting: "bg-risk/15 text-risk",
  "in-zone": "bg-bull/15 text-bull",
  "past-zone": "bg-bear/15 text-bear",
  invalidated: "bg-bear/15 text-bear",
  "target-hit": "bg-fg-3/15 text-fg-2",
};

const STANCE_TONE = {
  supports: "bg-bull/15 text-bull",
  mixed: "bg-fg-3/15 text-fg-2",
  against: "bg-risk/15 text-risk",
} as const;

/** A preview has no levels, so its status comes from where the server saw price. */
function previewStatus(plan: PublicPlan): PlanStatus {
  if (plan.recommendation === "hold") return "watching";
  return plan.analysis.technical.position;
}

/** Reward to risk to target 1 if entered at `price` now, or null once that no longer works. */
function liveRR(plan: TradePlan, price: number): number | null {
  const d = plan.direction === "long" ? 1 : -1;
  const risk = (price - plan.stopLoss) * d;
  const reward = (plan.takeProfit[0] - price) * d;
  return risk > 0 && reward > 0 ? reward / risk : null;
}

function Section({
  Icon,
  title,
  badge,
  lead,
  children,
}: {
  Icon: LucideIcon;
  title: string;
  badge?: React.ReactNode;
  /** Shown between the heading and the list (the risk section's lot size). */
  lead?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <h4 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-fg-2 uppercase">
          <Icon aria-hidden className="size-3.5 text-fg-3" />
          {title}
        </h4>
        {badge}
      </div>
      {lead}
      <ul className="mt-2 space-y-1.5 text-sm leading-snug text-fg-2">{children}</ul>
    </section>
  );
}

function Item({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden className="mt-[0.45rem] size-1 shrink-0 rounded-full bg-fg-3" />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** Dollars: cents below $100 ("$2.50"), whole dollars above ("$1,250"). */
// minimumFractionDigits keeps older Safari (< 15.4) from throwing on maximumFractionDigits: 0.
const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: n < 100 ? 2 : 0 }).format(n);
/** "1", "0.5", "2.25" */
const pct = (n: number) => String(Math.round(n * 100) / 100);

/**
 * The risk agent's lot size for the user's balance and risk %.
 * Signed out there's no size (it would reveal the stop distance); signed in
 * without a balance, a prompt points to the inputs above the dashboard.
 */
function SizingBlock({ sizing, signedIn, s, compact = false }: { sizing?: PositionSizing; signedIn: boolean; s: Dict["sizing"]; compact?: boolean }) {
  if (!sizing) {
    return (
      <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-3">
        <Scale aria-hidden className="size-3.5 shrink-0" />
        {signedIn ? s.noSizing : s.signedOut}
      </p>
    );
  }
  const size = s.lot(sizing.lots.toFixed(2));
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2.5",
        compact ? "mt-3" : "mt-2.5",
        sizing.highRisk ? "border-bear/40 bg-bear/10" : "border-line-strong bg-canvas/40",
      )}
    >
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        {/* Under the 0.01 minimum it isn't a recommendation: it's the smallest size the broker allows. */}
        <span className="text-xs text-fg-2">{sizing.highRisk ? s.minimum : s.recommended}</span>
        <span className={cn("num text-xl leading-none font-bold", sizing.highRisk ? "text-bear" : "text-fg")}>{size}</span>
      </p>
      {sizing.highRisk ? (
        <p className="mt-1.5 flex gap-1.5 text-2xs leading-snug text-bear">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          {s.highRisk(money(sizing.actualRisk), pct(sizing.actualRiskPercent), pct(sizing.riskPercent))}
        </p>
      ) : (
        !compact && (
          <p className="mt-1.5 text-2xs leading-snug text-fg-3">
            {s.detail(money(sizing.actualRisk), pct(sizing.actualRiskPercent), money(sizing.balance), money(sizing.stopDistance))}
            {sizing.capped && ` ${s.capped}`}
          </p>
        )
      )}
    </div>
  );
}

/** Five dots: how much structure agrees on the zone. */
function ConfluenceMeter({ value, label, hint }: { value: number; label: string; hint: string }) {
  const filled = Math.round(value * 5);
  return (
    <span className="inline-flex items-center gap-1.5 text-2xs text-fg-3">
      {label}
      <span role="img" aria-label={`${label}: ${filled}/5`} className="flex gap-0.5">
        {Array.from({ length: 5 }, (_, i) => (
          <span key={i} className={cn("size-1.5 rounded-full", i < filled ? "bg-gold" : "bg-line-strong")} />
        ))}
      </span>
      <InfoTip term={label}>{hint}</InfoTip>
    </span>
  );
}

export function EntryZoneCard({
  plan,
  price,
  mode,
  className,
}: {
  plan: TradePlan | PublicPlan;
  price: number;
  mode: TradingMode;
  className?: string;
}) {
  const { t } = useI18n();
  const z = t.zone;
  const { analysis } = plan;
  const long = plan.direction === "long";
  const full = hasLevels(plan) ? plan : null;
  const hold = plan.recommendation === "hold";

  const status: PlanStatus = full ? planStatus(price, full) : previewStatus(plan as PublicPlan);
  const distance = full ? (long ? price - full.entryZone.high : full.entryZone.low - price) : null;
  const rrNow = full ? liveRR(full, price) : analysis.risk.rrNow;
  // While watching (Hold), the chip still says how far the watched zone is.
  const distanceText = distance !== null && distance > 0 ? fmtUsd(distance) : "";
  const chip = status === "waiting" || (status === "watching" && distanceText) ? z.status.waiting(distanceText) : z.status[status](distanceText);
  const shownStatus: PlanStatus = status === "watching" && distanceText ? "waiting" : status;

  const tone = hold ? "text-fg" : long ? "text-bull" : "text-bear";
  const border = hold ? "border-line-strong" : long ? "border-bull/35" : "border-bear/35";

  const rationale = z.rationale(
    {
      status,
      long,
      distance: distance !== null && distance > 0 ? distance : null,
      sources: analysis.technical.sources,
      fundamental: analysis.fundamental,
      rrZone: analysis.risk.rrZone[0],
      rrNow,
    },
    t.eventName,
  );

  const desktop = useIsDesktop();
  const macroIgnored = analysis.fundamental.macro === "ignored";
  const hasEvent = analysis.fundamental.points.some((p) => p.kind === "event-ahead" || p.kind === "event-released");
  // The mode's own timeframe had no data, so the zone came from a coarser one.
  const degraded = analysis.technical.entryTf !== MODE_PROFILES[mode].entryTf;

  const agents = (
    <div className="divide-y divide-line">
      <Section
        Icon={BarChart3}
        title={z.agents.technical}
        badge={<ConfluenceMeter value={analysis.technical.confluence} label={z.confluence} hint={t.tip.confluence} />}
      >
        {analysis.technical.sources.map((s, i) => (
          <Item key={i}>
            <span className="inline-flex flex-wrap items-center gap-1">
              <span className="text-fg">{z.source(s, long)}</span>
              {s.low !== undefined && s.high !== undefined && (
                <span className="num text-xs text-fg-3">
                  {s.low === s.high ? fmtLevel(s.low) : `${fmtLevel(s.low)}–${fmtLevel(s.high)}`}
                </span>
              )}
              <InfoTip term={z.source(s, long)}>{z.sourceHint[s.kind]}</InfoTip>
            </span>
          </Item>
        ))}
      </Section>

      <Section
        Icon={Globe2}
        title={z.agents.fundamental}
        badge={
          macroIgnored ? (
            <span className="rounded bg-fg-3/15 px-1.5 py-0.5 text-2xs font-semibold text-fg-2">{z.macroIgnored}</span>
          ) : (
            <span className={cn("rounded px-1.5 py-0.5 text-2xs font-semibold", STANCE_TONE[analysis.fundamental.stance])}>
              {z.stance[analysis.fundamental.stance]}
            </span>
          )
        }
      >
        {analysis.fundamental.points.map((p, i) => (
          <Item key={i}>{z.fundamental(p, t.eventName)}</Item>
        ))}
        {!hasEvent && <Item>{z.noEvents(analysis.fundamental.horizonHours)}</Item>}
        {macroIgnored && <Item>{z.macroIgnoredNote}</Item>}
      </Section>

      <Section
        Icon={ShieldCheck}
        title={z.agents.risk}
        // Desktop only, and not on Hold (there's no trade to size). Phones show a compact copy under the zone.
        lead={desktop && !hold ? <SizingBlock sizing={analysis.risk.sizing} signedIn={full !== null} s={t.sizing} /> : undefined}
        badge={<span className="num rounded bg-bull/15 px-1.5 py-0.5 text-2xs font-semibold text-bull">{analysis.risk.rrZone[0].toFixed(1)} : 1</span>}
      >
        <Item>{z.risk.fromZone(analysis.risk.rrZone[0], analysis.risk.rrZone[1])}</Item>
        {!hold && <Item>{z.risk.now(rrNow)}</Item>}
        <Item>{z.risk.rule(analysis.risk.minRR)}</Item>
      </Section>
    </div>
  );

  return (
    <section aria-labelledby="entry-zone-title" className={cn("overflow-hidden rounded-xl border bg-raised/40", border, className)}>
      <div className="px-4 pt-3.5 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="entry-zone-title" className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-fg-2 uppercase">
            <Crosshair aria-hidden className={cn("size-3.5", tone)} />
            {z.title}
          </h3>
          <span role="status" className={cn("rounded-full px-2 py-0.5 text-2xs font-semibold", STATUS_TONE[shownStatus])}>
            {chip}
          </span>
        </div>

        {full ? (
          <p className={cn("num mt-2 text-3xl leading-none font-semibold tracking-tight", tone)}>
            {fmtLevel(full.entryZone.low)}
            <span className="mx-1.5 text-fg-3">–</span>
            {fmtLevel(full.entryZone.high)}
          </p>
        ) : (
          <p className="mt-2 flex items-center gap-2 text-sm font-medium text-fg-2">
            <Lock aria-hidden className="size-4 text-fg-3" />
            {z.locked}
          </p>
        )}
        <p className="mt-1.5 text-xs text-fg-3">{hold ? z.watchOrder(long) : z.order(long)}</p>

        {/* One combined answer: the technical, fundamental and risk reasons together */}
        <p className="mt-3 text-sm leading-relaxed text-fg">{rationale}</p>
        {degraded && <p className="mt-2 text-xs text-risk">{t.mode.degraded(analysis.technical.entryTf)}</p>}
        {/* Phones fold the agents away: keep the lot size in view. */}
        {!desktop && !hold && <SizingBlock sizing={analysis.risk.sizing} signedIn={full !== null} s={t.sizing} compact />}
      </div>

      <MobileCollapse label={z.why} className="border-t border-line" toggleClassName="px-4">
        {agents}
      </MobileCollapse>
    </section>
  );
}
