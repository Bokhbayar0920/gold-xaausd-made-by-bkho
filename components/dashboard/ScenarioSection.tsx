"use client";

import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { OZ_PER_LOT, type ScenarioResult } from "@/lib/risk";
import { LockedOverlay } from "@/components/auth/LockedOverlay";
import { ScenarioCard } from "./ScenarioCard";

export const LOT_SIZES = [0.01, 0.1, 1] as const;
export type LotSize = (typeof LOT_SIZES)[number];

export interface ScenarioResults {
  buyNow: ScenarioResult;
  sellNow: ScenarioResult;
  buyAlternative: ScenarioResult & { label: string };
  sellAlternative: ScenarioResult & { label: string };
}

interface ScenarioSectionProps {
  lots: LotSize;
  onLotsChange: (lots: LotSize) => void;
  /** Null for signed-out visitors: the server doesn't send the levels these are built from. */
  results: ScenarioResults | null;
  /** The signal's side: the card shown first on phones, where only one fits. */
  preferred: "buy" | "sell";
  /** Manual order buttons for each card (the owner only), rendered under its position bar. */
  actions?: { buy?: React.ReactNode; sell?: React.ReactNode };
  className?: string;
}

/** Risk assessment: both sides of a trade opened at the live price, side by side. */
export function ScenarioSection({ lots, onLotsChange, results, preferred, actions, className }: ScenarioSectionProps) {
  const { t } = useI18n();
  const [side, setSide] = useState<"buy" | "sell">(preferred);
  const s = t.scenario;
  const oz = Math.round(lots * OZ_PER_LOT * 100) / 100;

  return (
    <Panel
      id="scenarios"
      title={s.title}
      className={className}
      bodyClassName=""
      meta={
        <>
          <span className="hidden items-center gap-1 sm:inline-flex">
            {s.positionSize}
            <InfoTip term={s.positionSize}>{t.tip.positionSize}</InfoTip>
          </span>
          <div role="radiogroup" aria-label={s.positionSize} className="flex rounded-md bg-raised p-0.5">
            {LOT_SIZES.map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={lots === l}
                onClick={() => onLotsChange(l)}
                className={cn(
                  "num rounded px-2.5 py-2 text-xs transition-colors sm:py-1",
                  lots === l ? "bg-line-strong text-fg" : "text-fg-3 hover:text-fg-2",
                )}
              >
                {s.lot(l.toFixed(2))}
              </button>
            ))}
          </div>
          <span className="num">{s.oz(oz)}</span>
        </>
      }
    >
      <p className="max-w-prose px-4 text-sm text-fg-2 sm:px-5">
        {s.intro} {s.perDollar(lots.toFixed(2), `$${oz}`)}
      </p>
      {results ? (
        <>
          {/* Phones: a switch instead of two full cards stacked */}
          <div
            role="radiogroup"
            aria-label={s.sidePicker}
            className="mx-4 mt-4 grid grid-cols-2 gap-1 rounded-lg bg-raised p-1 sm:mx-5 md:hidden"
          >
            {(["buy", "sell"] as const).map((k) => {
              const Arrow = k === "buy" ? ArrowUpRight : ArrowDownRight;
              const active = side === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setSide(k)}
                  className={cn(
                    "flex min-h-11 items-center justify-center gap-1.5 rounded-md text-sm font-semibold transition-colors",
                    active ? "bg-line-strong text-fg" : "text-fg-3",
                  )}
                >
                  <Arrow aria-hidden className={cn("size-4", k === "buy" ? "text-bull" : "text-bear")} />
                  {s.ifNow(k === "buy")}
                </button>
              );
            })}
          </div>
          <div className="mt-1 grid divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
            <ScenarioCard
              side="buy"
              now={results.buyNow}
              alternative={results.buyAlternative}
              oz={oz}
              action={actions?.buy}
              className={cn(side !== "buy" && "max-md:hidden")}
            />
            <ScenarioCard
              side="sell"
              now={results.sellNow}
              alternative={results.sellAlternative}
              oz={oz}
              action={actions?.sell}
              className={cn(side !== "sell" && "max-md:hidden")}
            />
          </div>
        </>
      ) : (
        <LockedOverlay className="mt-1 px-4 pb-5 sm:px-5" message={t.locked.scenarios}>
          <ScenarioPlaceholder titles={[s.ifNow(true), s.ifNow(false)]} metrics={[s.maxProfit, s.maxLoss, s.winProbability]} />
        </LockedOverlay>
      )}
    </Panel>
  );
}

/** Shape of the two scenario cards for the locked view. Holds no real numbers. */
function ScenarioPlaceholder({ titles, metrics }: { titles: string[]; metrics: string[] }) {
  return (
    <div className="grid gap-8 py-5 md:grid-cols-2">
      {titles.map((title, i) => (
        <div key={title}>
          <p className="text-base font-semibold text-fg">{title}</p>
          <div className="mt-5 flex h-9 gap-0.5">
            <div className={cn("w-1/3 rounded-[3px]", i === 0 ? "bg-bear/20" : "bg-bull/10")} />
            <div className="w-1/3 rounded-[3px] bg-bull/20" />
            <div className={cn("w-1/3 rounded-[3px]", i === 0 ? "bg-bull/10" : "bg-bear/20")} />
          </div>
          <div className="mt-6 grid grid-cols-3 gap-4">
            {metrics.map((l) => (
              <div key={l}>
                <p className="text-xs text-fg-3">{l}</p>
                <p className="num mt-1 text-lg text-fg">00.0</p>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
