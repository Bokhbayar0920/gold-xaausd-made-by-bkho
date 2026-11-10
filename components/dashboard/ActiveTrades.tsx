"use client";

/**
 * Одоогийн арилжаа / Active trades: what's open right now.
 *
 *   - The signal trade: the setup locked on this device (hooks/useLockedSetup.ts), the one
 *     "set and forget" trade the setup engine triggered. Priced against the live spot every
 *     tick; P&L per ounce, in R (multiples of the risk), and in dollars when the user's lot
 *     size is known.
 *
 * Signed out: the active setup's name stays, its levels don't (the server never sends them).
 */
import { Activity, CircleCheck, Hash, Lock } from "lucide-react";
import { LockedOverlay } from "@/components/auth/LockedOverlay";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import type { LockedSetup } from "@/hooks/useLockedSetup";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtSigned, fmtUsd, fmtUtcTime } from "@/lib/format";
import { pnlTone } from "@/lib/format-money";
import { OZ_PER_LOT } from "@/lib/risk";
import type { SetupInfo } from "@/lib/signal/setups/types";
import type { PositionSizing } from "@/lib/types";
import { ConfidenceBadge, LevelGrid, LiveDot, ProgressTrack, SideBadge, TradeCard } from "./trade-cards";

interface ActiveTradesProps {
  /** The setup locked on this device (signed in). */
  locked: LockedSetup | null;
  /** Signed out: the server's active setup without levels. */
  preview: SetupInfo | null;
  /** Live spot price. */
  price: number;
  /** Lot size for the locked setup, when the user entered a balance and risk %. */
  sizing?: PositionSizing;
  className?: string;
}

export function ActiveTrades({ locked, preview, price, sizing, className }: ActiveTradesProps) {
  const { t } = useI18n();
  const a = t.trades;
  const count = locked || preview ? 1 : 0;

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
      {count === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-3">{a.activeEmpty}</p>
      ) : (
        <ul className="space-y-3">
          {locked && <SignalTradeCard setup={locked} price={price} sizing={sizing} />}
          {!locked && preview && <PreviewTradeCard setup={preview} />}
        </ul>
      )}
    </Panel>
  );
}

function SignalTradeCard({ setup, price, sizing }: { setup: LockedSetup; price: number; sizing?: PositionSizing }) {
  const { t } = useI18n();
  const a = t.trades;
  const d = t.decision;
  const long = setup.side === "long";
  const dir = long ? 1 : -1;
  const { entry, stopLoss, takeProfit, rewardToRisk } = setup.levels;
  const perOz = dir * (price - entry);
  const risk = Math.abs(entry - stopLoss);
  const r = risk > 0 ? perOz / risk : 0;
  const state = Math.abs(perOz) < 0.005 ? "flat" : perOz > 0 ? "profit" : "loss";
  const toward = perOz >= 0 ? a.toTarget(Math.min(100, (perOz / Math.abs(takeProfit - entry)) * 100).toFixed(0)) : a.toStop(Math.min(100, (-perOz / risk) * 100).toFixed(0));

  return (
    <TradeCard side={setup.side} label={`${a.signalTrade}: ${d.pattern[setup.pattern](long)}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SideBadge side={setup.side} />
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

      <p className="mt-2.5 flex items-start gap-1.5 text-xs text-fg-3">
        <Lock aria-hidden className="mt-0.5 size-3 shrink-0" />
        {d.lockedNote}
      </p>
    </TradeCard>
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
        <span className="text-sm font-semibold text-fg">
          {setup.tf} · {t.decision.pattern[setup.pattern](long)}
        </span>
      </div>
      <SetupIdLine id={setup.id} />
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
