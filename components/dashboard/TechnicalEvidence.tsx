"use client";

import { useI18n } from "@/components/i18n/LanguageProvider";
import { BiasTag } from "@/components/ui/BiasTag";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import type { Dict } from "@/lib/i18n/dictionary";
import type { Bias, TechnicalSignal } from "@/lib/types";

/** Which glossary entry explains each indicator. */
const TIP: Record<string, { term: string; key: keyof Dict["tip"] }> = {
  d1Trend: { term: "EMA", key: "ema" },
  h1Trend: { term: "EMA", key: "ema" },
  macd: { term: "MACD", key: "macd" },
  rsi: { term: "RSI", key: "rsi" },
  atr: { term: "ATR", key: "atr" },
  sr: { term: "Support / resistance", key: "sr" },
};

const TALLY: { bias: Bias; bar: string }[] = [
  { bias: "bullish", bar: "bg-bull" },
  { bias: "neutral", bar: "bg-fg-3" },
  { bias: "bearish", bar: "bg-bear" },
];

/** Indicator readings, with a tally of how many point each way. */
export function TechnicalEvidence({ signals, className }: { signals: TechnicalSignal[]; className?: string }) {
  const { t } = useI18n();
  const counts = TALLY.map((c) => ({ ...c, count: signals.filter((s) => s.bias === c.bias).length }));

  return (
    <Panel
      id="technicals"
      title={t.technical.title}
      collapsible
      meta={<span>{t.technical.count(signals.length)}</span>}
      className={className}
    >
      {/* Confluence tally */}
      <div>
        <div className="flex h-2 gap-0.5" aria-hidden>
          {counts
            .filter((c) => c.count > 0)
            .map((c) => (
              <div key={c.bias} className={cn("rounded-[2px]", c.bar)} style={{ flexGrow: c.count }} />
            ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
          {counts.map((c) => (
            <li key={c.bias} className="flex items-center gap-1.5">
              <span className="num text-sm text-fg">{c.count}</span>
              <BiasTag bias={c.bias} className="font-normal" />
            </li>
          ))}
        </ul>
      </div>

      <ul className="mt-4 divide-y divide-line border-t border-line">
        {signals.map((s) => {
          const tip = TIP[s.id];
          const tipText = tip ? t.tip[tip.key] : null;
          return (
          <li key={s.id} className="py-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="inline-flex items-center gap-1 text-sm font-medium text-fg">
                {t.technical.name[s.id] ?? s.name}
                {tip && typeof tipText === "string" && <InfoTip term={tip.term}>{tipText}</InfoTip>}
                <span className="num ml-2 rounded-[3px] border border-line px-1 py-px text-2xs font-normal text-fg-3">
                  {s.timeframe}
                </span>
              </p>
              <div className="flex shrink-0 items-baseline gap-4">
                <span className="num text-sm text-fg">{s.value}</span>
                <BiasTag bias={s.bias} className="w-[4.75rem]" />
              </div>
            </div>
            <p className="mt-1.5 max-w-[68ch] text-xs leading-relaxed text-fg-2">{s.detail}</p>
          </li>
          );
        })}
      </ul>
    </Panel>
  );
}
