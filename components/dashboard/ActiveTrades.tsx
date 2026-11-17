"use client";

/**
 * Одоогийн арилжаа / Active trades: what's open right now.
 *
 *   - The signal trades: every setup running now, as the server reports it on each refresh,
 *     the verdict's first. A new one shows here at once while older ones are still open;
 *     nothing is pinned on the device. Priced against the live spot every
 *     tick; P&L per ounce, in R (multiples of the risk), and in dollars when the user's lot
 *     size is known.
 *   - Saved trades (Premium, hooks/useSavedTrades.ts): trades the user saved, from here or the
 *     position calculator, watched in the background for their TP / SL (a Telegram alert, and
 *     the trade closes). Each can be closed by hand. The signal trade, once saved, stays one
 *     card. Below them, the trades closed in the last week and how.
 *
 * Signed out: the active setup's name stays, its levels don't (the server never sends them).
 */
import { Activity, BellRing, CircleCheck, CircleX, Clock, Hash, X } from "lucide-react";
import { LockedOverlay } from "@/components/auth/LockedOverlay";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import type { SavedTrades } from "@/hooks/useSavedTrades";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtPrice, fmtSigned, fmtUsd, fmtUtcTime } from "@/lib/format";
import { pnlTone } from "@/lib/format-money";
import { OZ_PER_LOT } from "@/lib/risk";
import type { ActiveSetup, SetupInfo } from "@/lib/signal/setups/types";
import type { PositionSizing } from "@/lib/types";
import { TIER_RULES } from "@/lib/tier/access";
import type { SavedTrade, TradeSide } from "@/lib/user-trades";
import { STYLE_OF_TIMEFRAME, styleOfSetupId, type StyleFilter, type TradeStyle } from "@/lib/signal/styles";
import { CloseTradeButton, SaveTradeButton } from "./saved-trade-controls";
import { StyleBadge, StyleFilterBar, styleCounts } from "./trade-styles";
import { ConfidenceBadge, LevelGrid, LiveDot, ProgressTrack, SideBadge, TradeCard } from "./trade-cards";

interface ActiveTradesProps {
  /** The verdict's setup (signed in), listed first. */
  current: ActiveSetup | null;
  /** Every setup running now (signed in), the verdict's included; each gets its own card. */
  running: ActiveSetup[];
  /** Signed out: the running setups without levels. */
  previews: SetupInfo[];
  /** Live spot price. */
  price: number;
  /** Lot size for a setup, when the user entered a balance and risk %. */
  sizingFor?: (setup: ActiveSetup) => PositionSizing | undefined;
  /** The user's saved trades; null when signed out or without alert access. */
  saved: SavedTrades | null;
  /** The bell is on and Telegram linked: TP / SL alerts can reach the user. */
  alertsReady: boolean;
  /** Which trading style to show (shared with Pending setups). */
  filter: StyleFilter;
  onFilter: (next: StyleFilter) => void;
  /** What to say when nothing is open (the multi-strategy view has no pending setups). */
  emptyNote?: string;
  className?: string;
}

export function ActiveTrades({ current, running, previews, price, sizingFor, saved, alertsReady, filter, onFilter, emptyNote, className }: ActiveTradesProps) {
  const { t } = useI18n();
  const a = t.trades;
  const all = saved?.trades ?? [];
  const open = all.filter((x) => x.status === "open");
  // The verdict's setup first, then every other running one.
  const signals: ActiveSetup[] = [...(current ? [current] : []), ...running.filter((s) => s.id !== current?.id)];
  // A saved signal trade stays one card (with its saved badge and Close).
  const savedFor = (id: string) => open.find((x) => x.setupId === id) ?? null;
  const shownIds = new Set(signals.map((s) => s.id));
  const others = open.filter((x) => !x.setupId || !shownIds.has(x.setupId));
  const closed = all.filter((x) => x.status === "closed").slice(0, 5);
  const count = signals.length + previews.length + others.length;
  // By trading style: a setup's chart decides it; a trade typed by hand has none (shown under All).
  const counts = styleCounts([
    ...signals.map((s) => STYLE_OF_TIMEFRAME[s.tf]),
    ...previews.map((p) => STYLE_OF_TIMEFRAME[p.tf]),
    ...others.map((x) => styleOfSetupId(x.setupId)),
  ]);
  const keep = (style: TradeStyle | null) => filter === "all" || style === filter;
  const shownSignals = signals.filter((s) => keep(STYLE_OF_TIMEFRAME[s.tf]));
  const shownPreviews = previews.filter((p) => keep(STYLE_OF_TIMEFRAME[p.tf]));
  const shownOthers = others.filter((x) => keep(styleOfSetupId(x.setupId)));
  const shown = shownSignals.length + shownPreviews.length + shownOthers.length;

  return (
    <Panel
      id="active-trades"
      title={
        <span className="inline-flex items-center gap-2">
          <Activity aria-hidden className="size-4 text-fg-3" />
          {a.activeTitle}
          {count > 0 && <span className="num rounded bg-raised px-1.5 text-2xs text-fg-2">{count}</span>}
        </span>
      }
      meta={count > 0 ? <LiveDot label={a.live} /> : undefined}
      bodyClassName="px-4 pb-4 sm:px-5"
      className={className}
    >
      {count > 0 && <StyleFilterBar value={filter} onChange={onFilter} counts={counts} />}
      {count === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-3">{emptyNote ?? a.activeEmpty}</p>
      ) : shown === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-3">
          {t.styles.empty(t.mode.name[filter as TradeStyle])}
        </p>
      ) : (
        <ul className="space-y-3">
          {shownSignals.map((s) => (
            <SignalTradeCard
              key={s.id}
              setup={s}
              price={price}
              sizing={sizingFor?.(s)}
              saved={saved}
              savedTrade={savedFor(s.id)}
            />
          ))}
          {shownPreviews.map((p) => (
            <PreviewTradeCard key={p.id} setup={p} />
          ))}
          {saved && shownOthers.map((trade) => <SavedTradeCard key={trade.id} trade={trade} price={price} saved={saved} />)}
        </ul>
      )}
      {saved && open.length > 0 && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-fg-3">
          <BellRing aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", alertsReady ? "text-bull" : "text-risk")} />
          {alertsReady ? t.saved.watching : t.saved.alertsOff}
        </p>
      )}
      {closed.length > 0 && <ClosedList trades={closed} />}
    </Panel>
  );
}

/** Where a trade stands at the live price: per ounce, in R, and how far toward the target or stop. */
function livePnl(side: TradeSide, entry: number, stop: number, target: number, price: number) {
  const perOz = (side === "long" ? 1 : -1) * (price - entry);
  const risk = Math.abs(entry - stop);
  return {
    perOz,
    r: risk > 0 ? perOz / risk : 0,
    state: Math.abs(perOz) < 0.005 ? ("flat" as const) : perOz > 0 ? ("profit" as const) : ("loss" as const),
    toTarget: Math.min(100, (perOz / Math.abs(target - entry)) * 100),
    toStop: Math.min(100, (-perOz / risk) * 100),
  };
}

function SignalTradeCard({
  setup,
  price,
  sizing,
  saved,
  savedTrade,
}: {
  setup: ActiveSetup;
  price: number;
  sizing?: PositionSizing;
  saved: SavedTrades | null;
  /** This setup's open saved trade, once saved. */
  savedTrade: SavedTrade | null;
}) {
  const { t } = useI18n();
  const a = t.trades;
  const d = t.decision;
  const long = setup.side === "long";
  const { entry, stopLoss, takeProfit, rewardToRisk } = setup.levels;
  const { perOz, r, state, toTarget, toStop } = livePnl(setup.side, entry, stopLoss, takeProfit, price);
  const toward = perOz >= 0 ? a.toTarget(toTarget.toFixed(0)) : a.toStop(toStop.toFixed(0));

  return (
    <TradeCard side={setup.side} label={`${a.signalTrade}: ${d.pattern[setup.pattern](long)}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SideBadge side={setup.side} />
            <StyleBadge style={STYLE_OF_TIMEFRAME[setup.tf]} />
            <span className="text-2xs font-semibold tracking-wide text-fg-3 uppercase">{a.signalTrade}</span>
            {setup.confidence && <ConfidenceBadge confidence={setup.confidence} />}
          </div>
          <p className="mt-1.5 text-sm font-semibold text-fg">
            {setup.tf} · {d.pattern[setup.pattern](long)}
          </p>
          <SetupIdLine id={setup.id} />
        </div>
        <div className="text-right">
          <p className="text-2xs text-fg-3">{a.floating}</p>
          <p className={cn("num text-lg leading-tight font-semibold", pnlTone(perOz))}>{a.rMultiple(fmtSigned(r, 2))}</p>
          <p className={cn("num text-xs", pnlTone(perOz))}>{a.perOz(fmtSigned(perOz))}</p>
          {sizing && <p className={cn("num text-xs", pnlTone(perOz))}>{a.money(fmtUsd(perOz * sizing.lots * OZ_PER_LOT), sizing.lots.toFixed(2))}</p>}
        </div>
      </div>

      <LevelGrid
        className="mt-3"
        items={[
          { label: a.entry, value: fmtLevel(entry) },
          { label: a.current, value: fmtLevel(price), strong: true, tone: pnlTone(perOz) },
          { label: a.stopLoss, value: fmtLevel(stopLoss), tone: "text-bear" },
          { label: a.takeProfit, value: fmtLevel(takeProfit), tone: "text-bull" },
        ]}
      />

      <ProgressTrack side={setup.side} entry={entry} stop={stopLoss} target={takeProfit} price={price} label={toward} />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
        <span className={cn("inline-flex items-center gap-1.5 font-medium", pnlTone(perOz))}>
          <CircleCheck aria-hidden className="size-3.5" />
          {a.status[state]} · {toward}
        </span>
        <span className="num text-fg-3">
          {a.rr} {rewardToRisk.toFixed(1)} : 1 · {a.triggered(fmtUtcTime(setup.triggeredAt))}
        </span>
      </div>


      {saved && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          {savedTrade ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-bull">
                <BellRing aria-hidden className="size-3.5" />
                {t.saved.tracked}
              </span>
              <CloseTradeButton trade={savedTrade} price={price} close={saved.close} />
            </>
          ) : (
            <SaveTradeButton
              label={t.saved.track}
              onSave={() => saved.save({ side: setup.side, entry, stopLoss, takeProfit, lots: sizing?.lots ?? null, setupId: setup.id })}
            />
          )}
        </div>
      )}
    </TradeCard>
  );
}

/** "09:42 UTC" today, "Nov 9, 09:42 UTC" before. */
function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date().toISOString().slice(0, 10) === iso.slice(0, 10);
  return today ? fmtUtcTime(iso) : `${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(d)}, ${fmtUtcTime(iso)}`;
}

/** A trade the user saved, watched in the background until its stop or target (or Close). */
function SavedTradeCard({ trade, price, saved }: { trade: SavedTrade; price: number; saved: SavedTrades }) {
  const { t } = useI18n();
  const a = t.trades;
  const s = t.saved;
  const { entry, stopLoss, takeProfit, lots } = trade;
  const { perOz, r, state, toTarget, toStop } = livePnl(trade.side, entry, stopLoss, takeProfit, price);
  const toward = perOz >= 0 ? a.toTarget(toTarget.toFixed(0)) : a.toStop(toStop.toFixed(0));
  const rr = Math.abs(takeProfit - entry) / Math.abs(entry - stopLoss);
  const style = styleOfSetupId(trade.setupId);

  return (
    <TradeCard side={trade.side} label={`${s.title}: ${trade.side === "long" ? a.long : a.short} ${fmtPrice(entry)}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SideBadge side={trade.side} />
            {style && <StyleBadge style={style} />}
            <span className="text-2xs font-semibold tracking-wide text-fg-3 uppercase">{s.title}</span>
          </div>
          {trade.setupId ? <SetupIdLine id={trade.setupId} /> : <p className="mt-1.5 text-xs text-fg-2">{s.custom}</p>}
          <p className="mt-0.5 text-2xs text-fg-3">{s.savedAt(when(trade.createdAt))}</p>
        </div>
        <div className="text-right">
          <p className="text-2xs text-fg-3">{a.floating}</p>
          <p className={cn("num text-lg leading-tight font-semibold", pnlTone(perOz))}>{a.rMultiple(fmtSigned(r, 2))}</p>
          <p className={cn("num text-xs", pnlTone(perOz))}>{a.perOz(fmtSigned(perOz))}</p>
          {lots !== null && <p className={cn("num text-xs", pnlTone(perOz))}>{a.money(fmtUsd(perOz * lots * OZ_PER_LOT), lots.toFixed(2))}</p>}
        </div>
      </div>

      <LevelGrid
        className="mt-3"
        items={[
          { label: a.entry, value: fmtLevel(entry) },
          { label: a.current, value: fmtLevel(price), strong: true, tone: pnlTone(perOz) },
          { label: a.stopLoss, value: fmtLevel(stopLoss), tone: "text-bear" },
          { label: a.takeProfit, value: fmtLevel(takeProfit), tone: "text-bull" },
        ]}
      />
      <ProgressTrack side={trade.side} entry={entry} stop={stopLoss} target={takeProfit} price={price} label={toward} />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs">
        <span className={cn("inline-flex items-center gap-1.5 font-medium", pnlTone(perOz))}>
          <CircleCheck aria-hidden className="size-3.5" />
          {a.status[state]} · {toward}
        </span>
        <span className="num text-fg-3">
          {a.rr} {rr.toFixed(1)} : 1
        </span>
      </div>
      <div className="mt-3 flex justify-end border-t border-line pt-3">
        <CloseTradeButton trade={trade} price={price} close={saved.close} />
      </div>
    </TradeCard>
  );
}

/** The last trades that closed: at the target, at the stop, or by hand. */
function ClosedList({ trades }: { trades: SavedTrade[] }) {
  const { t } = useI18n();
  const s = t.saved;
  return (
    <div className="mt-4">
      <h3 className="text-2xs font-semibold tracking-wide text-fg-3 uppercase">{s.recent}</h3>
      <ul className="mt-1.5 divide-y divide-line">
        {trades.map((tr) => {
          const Icon = tr.closeReason === "tp" ? CircleCheck : tr.closeReason === "sl" ? CircleX : X;
          const tone = tr.closeReason === "tp" ? "text-bull" : tr.closeReason === "sl" ? "text-bear" : "text-fg-3";
          const reason =
            tr.closeReason === "tp"
              ? s.reason.tp(fmtPrice(tr.closePrice ?? tr.takeProfit))
              : tr.closeReason === "sl"
                ? s.reason.sl(fmtPrice(tr.closePrice ?? tr.stopLoss))
                : s.reason.manual;
          return (
            <li key={tr.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-xs">
              <span className="inline-flex items-center gap-2">
                <SideBadge side={tr.side} />
                <span className="num text-fg-2">{fmtPrice(tr.entry)}</span>
              </span>
              <span className={cn("inline-flex items-center gap-1 font-medium", tone)}>
                <Icon aria-hidden className="size-3.5" />
                {reason}
              </span>
              <span className="num inline-flex items-center gap-1 text-fg-3">
                {tr.closedAt ? when(tr.closedAt) : ""}
                {tr.alert === "sent" && (
                  <>
                    {" · "}
                    <BellRing aria-hidden className="size-3" />
                    {s.alertSent}
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Signed out: which trade is running, with placeholder numbers behind the sign-in overlay. */
function PreviewTradeCard({ setup }: { setup: SetupInfo }) {
  const { t } = useI18n();
  const a = t.trades;
  const long = setup.side === "long";
  return (
    <TradeCard side={setup.side}>
      <div className="flex flex-wrap items-center gap-2">
        <SideBadge side={setup.side} />
        <StyleBadge style={STYLE_OF_TIMEFRAME[setup.tf]} />
        <span className="text-sm font-semibold text-fg">
          {setup.tf} · {t.decision.pattern[setup.pattern](long)}
        </span>
      </div>
      <SetupIdLine id={setup.id} />
      {/* Free: when this setup's levels reach the public track record at the latest (or as soon as it closes). */}
      <p className="mt-1 flex items-center gap-1 text-2xs text-fg-3">
        <Clock aria-hidden className="size-3 shrink-0" />
        {t.tier.delayedCard(TIER_RULES.freeDelayMinutes, fmtUtcTime(new Date(Date.parse(setup.triggeredAt) + TIER_RULES.freeDelayMinutes * 60_000).toISOString()))}
      </p>
      <LockedOverlay className="mt-3" message={a.activeSignIn}>
        <LevelGrid
          items={[a.entry, a.current, a.stopLoss, a.takeProfit].map((label) => ({ label, value: "0,000.00" }))}
        />
      </LockedOverlay>
    </TradeCard>
  );
}

export function SetupIdLine({ id }: { id: string }) {
  const { t } = useI18n();
  return (
    <p className="mt-1 flex items-center gap-1 text-2xs text-fg-3" title={t.trades.setupId}>
      <Hash aria-hidden className="size-3 shrink-0" />
      <span className="sr-only">{t.trades.setupId}: </span>
      <span className="num truncate">{id}</span>
    </p>
  );
}
