"use client";

/**
 * AI Advisor / Beginner Tip: one plain-language sentence on what to do
 * about the current verdict, for people with no trading experience.
 *
 * Hold is calm guidance (soft blue). Buy and Sell are a safety reminder
 * about the stop loss (soft amber, the dashboard's risk colour). Strong
 * buy and strong sell use the same tip as buy and sell.
 */
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import type { Recommendation } from "@/lib/types";

type TipKind = "hold" | "buy" | "sell";

const KIND: Record<Recommendation, TipKind> = {
  strong_buy: "buy",
  buy: "buy",
  hold: "hold",
  sell: "sell",
  strong_sell: "sell",
};

const TONE: Record<TipKind, { box: string; title: string }> = {
  hold: { box: "border-info/30 bg-info/10", title: "text-info" },
  buy: { box: "border-risk/30 bg-risk/10", title: "text-risk" },
  sell: { box: "border-risk/30 bg-risk/10", title: "text-risk" },
};

export function BeginnerTip({
  recommendation,
  range = false,
  className,
}: {
  recommendation: Recommendation;
  /** The trade is a range bounce (Active / Range mode): no "the algorithm sees a trend". */
  range?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const kind = KIND[recommendation];
  const text = range && kind !== "hold" ? t.advisor[kind === "buy" ? "rangeBuy" : "rangeSell"] : t.advisor[kind];
  const tone = TONE[kind];

  return (
    <aside
      aria-label={t.advisor.region}
      // Announce the new advice when the verdict changes.
      aria-live="polite"
      className={cn("rounded-xl border px-4 py-3.5", tone.box, className)}
    >
      <p className="text-sm leading-relaxed text-fg">
        <span aria-hidden className="mr-1.5">
          💡
        </span>
        <span className={cn("font-semibold", tone.title)}>{t.advisor.title}:</span> {text}
      </p>
    </aside>
  );
}
