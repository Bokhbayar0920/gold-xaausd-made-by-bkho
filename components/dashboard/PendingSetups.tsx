"use client";

/**
 * Хүлээгдэж буй арилжаа / Pending setups: trades that haven't triggered yet.
 *
 *   - The setup engine's pending setups (lib/signal/setups engine step 6): the pattern is in
 *     place and every gate passes; it triggers if the bar forming now closes inside the entry
 *     zone. Shown with the zone, the stop and target for a fill at the zone's edge, the live
 *     distance to the zone, a countdown to the deciding close, and the conditions.
 * Range-mode setups (range-engine.ts) list their own conditions: the bar has to reach the
 * level first, then close back inside the zone, plus their confidence score.
 *
 * Signed out: which setups are waiting and when they're decided; no prices (the server strips them).
 */
import { CircleCheck, Clock, Hourglass, Info, ListChecks, Target } from "lucide-react";
import { LockedOverlay } from "@/components/auth/LockedOverlay";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtUsd, fmtUtcTime } from "@/lib/format";
import type { PendingSetup, PendingSetupInfo, PreviewSetupState, SetupGate, SetupState } from "@/lib/signal/setups/types";
import { STYLE_OF_TIMEFRAME, type StyleFilter, type TradeStyle } from "@/lib/signal/styles";
import { SetupIdLine } from "./ActiveTrades";
import { StyleBadge, StyleFilterBar, styleCounts } from "./trade-styles";
import { ConfidenceBadge, Countdown, LevelGrid, SideBadge, TradeCard } from "./trade-cards";

interface PendingSetupsProps {
  /** The setup engine's answer for the current mode (full, or the signed-out preview). */
  setups: SetupState | PreviewSetupState;
  /** Live spot price, for the distance to each zone. */
  price: number;
  /** A trade is running: a new trigger becomes another trade (and alert), it doesn't replace it. */
  tradeRunning: boolean;
  /** Which trading style to show (shared with Active trades). */
  filter: StyleFilter;
  onFilter: (next: StyleFilter) => void;
  className?: string;
}

const hasZone = (p: PendingSetup | PendingSetupInfo): p is PendingSetup => "entryZone" in p;

export function PendingSetups({ setups, price, tradeRunning, filter, onFilter, className }: PendingSetupsProps) {
  const { t } = useI18n();
  const a = t.trades;
  // A signal from before pending setups existed has none.
  const all = setups.pending ?? [];
  const counts = styleCounts(all.map((p) => STYLE_OF_TIMEFRAME[p.tf]));
  const pending = filter === "all" ? all : all.filter((p) => STYLE_OF_TIMEFRAME[p.tf] === filter);
  const count = all.length;
  const gate = (tf: string) => setups.gates.find((g) => g.tf === tf);
  const anyTrend = setups.gates.some((g) => g.data && g.trend !== "none");

  return (
    <Panel
      id="pending-setups"
      title={
        <span className="inline-flex items-center gap-2">
          <Hourglass aria-hidden className="size-4 text-fg-3" />
          {a.pendingTitle}
          {count > 0 && <span className="num rounded bg-raised px-1.5 text-2xs text-fg-2">{count}</span>}
        </span>
      }
      bodyClassName="px-4 pb-4 sm:px-5"
      className={className}
    >
      {tradeRunning && pending.length > 0 && (
        <p className="mb-3 flex items-start gap-2 rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-xs text-fg-2">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-info" />
          {a.oneAtATime}
        </p>
      )}
      {count > 0 && <StyleFilterBar value={filter} onChange={onFilter} counts={counts} />}
      {count === 0 ? (
        <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center">
          <p className="text-sm text-fg-2">{a.pendingEmpty}</p>
          {/* Free: no per-chart readings were sent, so don't claim "no trend". */}
          {!("gatesLocked" in setups && setups.gatesLocked) && (
            <p className="mx-auto mt-1 max-w-md text-xs text-fg-3">{anyTrend ? a.noPattern : a.noTrend}</p>
          )}
        </div>
      ) : pending.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-3">
          {t.styles.empty(t.mode.name[filter as TradeStyle])}
        </p>
      ) : (
        <ul className="space-y-3">
          {pending.map((p) =>
            hasZone(p) ? (
              <PendingCard key={p.id} setup={p} price={price} gate={gate(p.tf)} />
            ) : (
              <PendingPreviewCard key={p.id} setup={p} />
            ),
          )}
        </ul>
      )}
    </Panel>
  );
}

function CardHeader({ setup }: { setup: PendingSetupInfo }) {
  const { t } = useI18n();
  const a = t.trades;
  const long = setup.side === "long";
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <SideBadge side={setup.side} />
          <StyleBadge style={STYLE_OF_TIMEFRAME[setup.tf]} />
          <span className="text-sm font-semibold text-fg">
            {setup.tf} · {t.decision.pattern[setup.pattern](long)}
          </span>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-fg-3">
          {t.decision.source[setup.pattern]}
          {setup.confidence && <ConfidenceBadge confidence={setup.confidence} />}
        </p>
        <SetupIdLine id={setup.id} />
      </div>
      <span className="num inline-flex items-center gap-1.5 rounded-md bg-raised px-2 py-1 text-xs text-fg-2">
        <Clock aria-hidden className="size-3.5 text-fg-3" />
        <Countdown iso={setup.closesAt} render={(left) => a.closesIn(left)} />
      </span>
    </div>
  );
}

function PendingCard({ setup, price, gate }: { setup: PendingSetup; price: number; gate?: SetupGate }) {
  const { t } = useI18n();
  const a = t.trades;
  const long = setup.side === "long";
  const { from, to, toOpen } = setup.entryZone;
  const dir = long ? 1 : -1;
  // Distance from the live price to the zone, in the direction price has to travel.
  const before = dir * (from - price);
  const past = !toOpen && dir * (price - to) > 0;
  const inZone = before <= 0 && !past;
  const zoneText = toOpen ? a.zoneOpen(fmtLevel(from), long) : `${fmtLevel(from)} – ${fmtLevel(to)}`;

  const r = t.range;
  const rangeSetup = setup.pattern === "range-bounce";
  const conditions: { ok: boolean | null; text: string }[] = rangeSetup
    ? [
        ...(setup.touch !== undefined ? [{ ok: null, text: r.condTouch(setup.tf, fmtLevel(setup.touch), long) }] : []),
        { ok: null, text: r.condClose(fmtLevel(from), fmtLevel(to), long) },
        { ok: null, text: a.condTime(fmtUtcTime(setup.closesAt)) },
        ...(gate?.data
          ? [
              {
                ok: (gate.tradeAdx ?? 99) < 20,
                text: r.condAdx(setup.tf, gate.tradeAdx === null ? "—" : gate.tradeAdx.toFixed(0)),
              },
              { ok: gate.trend !== (long ? "down" : "up"), text: r.condDir(setup.directionTf) },
            ]
          : []),
        ...(setup.confidence
          ? [{ ok: setup.confidence.score >= 60, text: r.condConfidence(String(setup.confidence.score)) }]
          : []),
      ]
    : [
        { ok: null, text: a.condClose(setup.tf, fmtLevel(from), long) },
        ...(!toOpen ? [{ ok: null, text: a.condCap(fmtLevel(to), long) }] : []),
        { ok: null, text: a.condTime(fmtUtcTime(setup.closesAt)) },
        ...(gate?.data
          ? [
              {
                ok: gate.trend === (long ? "up" : "down") && gate.adxRising,
                text: a.condTrend(setup.directionTf, long, gate.adx === null ? "—" : gate.adx.toFixed(0)),
              },
              {
                ok: (gate.tradeAdx ?? 0) > 20,
                text: a.condAdx(setup.tf, gate.tradeAdx === null ? "—" : gate.tradeAdx.toFixed(0)),
              },
            ]
          : []),
      ];

  return (
    <TradeCard side={setup.side}>
      <CardHeader setup={setup} />

      <div className={cn("mt-3 rounded-lg border px-3 py-2.5", inZone ? "border-risk/50 bg-risk/10" : "border-line bg-panel/60")}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 text-2xs text-fg-3">
            <Target aria-hidden className="size-3.5" />
            {a.zone}
          </span>
          <span className={cn("num text-xs", inZone ? "font-semibold text-risk" : "text-fg-3")}>
            {inZone ? a.inZone : past ? a.pastZone(long) : a.away(fmtUsd(before))}
          </span>
        </div>
        <p className="num mt-0.5 text-base font-semibold text-fg">{zoneText}</p>
      </div>

      <p className="mt-3 text-2xs text-fg-3">{a.levelsAt}</p>
      <LevelGrid
        className="mt-1"
        cols={4}
        items={[
          { label: a.entry, value: fmtLevel(setup.levels.entry) },
          { label: a.stopLoss, value: fmtLevel(setup.levels.stopLoss), tone: "text-bear" },
          { label: a.takeProfit, value: fmtLevel(setup.levels.takeProfit), tone: "text-bull" },
          { label: a.rr, value: `${setup.levels.rewardToRisk.toFixed(1)} : 1`, tone: "text-bull" },
        ]}
      />

      <div className="mt-3 border-t border-line pt-2.5">
        <p className="flex items-center gap-1.5 text-2xs font-semibold tracking-wide text-fg-2 uppercase">
          <ListChecks aria-hidden className="size-3.5" />
          {a.conditions}
        </p>
        <ul className="mt-1.5 space-y-1">
          {conditions.map((c, k) => (
            <li key={k} className="flex items-start gap-2 text-xs leading-snug">
              {c.ok === null ? (
                <Clock aria-hidden className="mt-px size-3.5 shrink-0 text-fg-3" />
              ) : (
                <CircleCheck aria-hidden className={cn("mt-px size-3.5 shrink-0", c.ok ? "text-bull" : "text-fg-3")} />
              )}
              <span className={c.ok === false ? "text-fg-3" : "text-fg-2"}>{c.text}</span>
            </li>
          ))}
        </ul>
      </div>
    </TradeCard>
  );
}

function PendingPreviewCard({ setup }: { setup: PendingSetupInfo }) {
  const { t } = useI18n();
  const a = t.trades;
  return (
    <TradeCard side={setup.side}>
      <CardHeader setup={setup} />
      <LockedOverlay className="mt-3" message={a.pendingSignIn}>
        <div className="rounded-lg border border-line px-3 py-2.5">
          <p className="text-2xs text-fg-3">{a.zone}</p>
          <p className="num mt-0.5 text-base font-semibold">0,000.00 – 0,000.00</p>
        </div>
        <LevelGrid
          className="mt-3"
          items={[a.entry, a.stopLoss, a.takeProfit, a.rr].map((label) => ({ label, value: "0,000.00" }))}
        />
      </LockedOverlay>
    </TradeCard>
  );
}
