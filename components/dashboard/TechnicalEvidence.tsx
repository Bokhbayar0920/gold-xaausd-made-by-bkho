"use client";

/**
 * The technical agent's share of the direction score, one row per input:
 * a centre-zero strength bar (right and green = bullish, left and red =
 * bearish), the points it contributes out of its maximum, and a bias tag.
 * Order blocks / sweeps and the long-term EMAs add badges for what's active.
 * The engine's English sentence stays available, folded, under each row.
 */
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { BiasTag } from "@/components/ui/BiasTag";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import type { Dict } from "@/lib/i18n/dictionary";
import type { SignalComponent, SignalResponse } from "@/lib/market-api";
import type { Bias, TechnicalSignal } from "@/lib/types";

/** Chart timeframe of each input. */
const TF: Record<string, string> = { d1Trend: "D1", h1Trend: "H1", macd: "H1", rsi: "H4", structure: "H1", emaLong: "D1" };
/** Which glossary entry explains each input. */
const TIP: Record<string, keyof Dict["tip"]> = { d1Trend: "ema", h1Trend: "ema", macd: "macd", rsi: "rsi" };

/** An input's bias, with the engine's own neutral band (score.thresholds.neutral). */
export const biasOf = (c: SignalComponent, neutral = 0.1): Bias =>
  !c.available ? "neutral" : c.score >= neutral ? "bullish" : c.score <= -neutral ? "bearish" : "neutral";
/** Points for display, truncated toward zero: 14.97 shows "+14.9", never "+15" next to a Neutral gauge. */
export const signedPts = (n: number) => {
  const r = Math.trunc(n * 10) / 10;
  const text = Number.isInteger(r) ? String(Math.abs(r)) : Math.abs(r).toFixed(1);
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${text}`;
};

/** Centre-zero bar: the fill runs from the middle toward the side the input points to. */
export function StrengthBar({ value, className }: { value: number; className?: string }) {
  const v = Math.max(-1, Math.min(1, value));
  return (
    <div className={cn("relative h-2 rounded-full bg-line", className)} aria-hidden>
      <div className="absolute inset-y-[-2px] left-1/2 w-px bg-fg-3" />
      <div
        className={cn("absolute inset-y-0 rounded-full", v >= 0 ? "bg-bull" : "bg-bear")}
        style={v >= 0 ? { left: "50%", width: `${v * 50}%` } : { right: "50%", width: `${-v * 50}%` }}
      />
    </div>
  );
}

function Badge({ tone, children }: { tone: "bull" | "bear" | "muted"; children: React.ReactNode }) {
  return (
    <li
      className={cn(
        "rounded-md border px-2 py-0.5 text-2xs font-medium",
        tone === "bull" ? "border-bull/35 bg-bull/10 text-bull" : tone === "bear" ? "border-bear/35 bg-bear/10 text-bear" : "border-line bg-raised text-fg-3",
      )}
    >
      {children}
    </li>
  );
}

export function TechnicalEvidence({
  score,
  signals,
  className,
}: {
  score: SignalResponse["score"];
  /** The engine's indicator rows: used here for the daily range (ATR). */
  signals: TechnicalSignal[];
  className?: string;
}) {
  const { t } = useI18n();
  const tp = t.techPanel;
  const rows = score.components.filter((c) => c.group === "technical");
  const atr = signals.find((s) => s.id === "atr");
  const { structure, emas } = score;
  const dir = score.direction;

  return (
    <Panel
      id="technicals"
      title={t.technical.title}
      collapsible
      meta={dir && <span className="num">{t.gauge.technical(signedPts(dir.technicalPoints), Math.round(dir.technicalMax))}</span>}
      className={className}
    >
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((c) => {
          // The engine's points, rescaled like the header's, so the rows always add up to it.
          const row = dir?.inputs?.find((x) => x.id === c.id);
          const pts = row ? row.points : c.available ? c.weight * c.score : 0;
          const maxPts = row ? row.maxPoints : c.weight;
          const tipKey = TIP[c.id];
          const tipText = tipKey ? t.tip[tipKey] : c.id === "structure" ? tp.structureTip : c.id === "emaLong" ? tp.emaTip : null;
          return (
            <li key={c.id} className="py-3">
              {/* Name on its own line on phones (long Mongolian names never truncate); one row on wider screens. */}
              <div className="grid gap-y-2 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] sm:items-center sm:gap-x-3">
                <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-medium text-fg">
                  <span>{tp.rowName[c.id] ?? c.label}</span>
                  <span className="num shrink-0 rounded-[3px] border border-line px-1 py-px text-2xs font-normal text-fg-3">{TF[c.id] ?? ""}</span>
                  {typeof tipText === "string" && <InfoTip term={tp.rowName[c.id] ?? c.label}>{tipText}</InfoTip>}
                </p>
                <div className="flex min-w-0 items-center gap-3">
                  {c.available ? <StrengthBar value={c.score} className="min-w-0 flex-1" /> : <span className="flex-1 text-xs text-fg-3">{tp.noData}</span>}
                  <span className="num w-[5.75rem] shrink-0 text-right text-sm whitespace-nowrap text-fg">
                    {signedPts(pts)}
                    <span className="text-fg-3"> / {maxPts}</span>
                  </span>
                  <BiasTag bias={biasOf(c, score.thresholds.neutral)} className="w-[4.75rem] shrink-0" />
                </div>
              </div>

              {/* What's active, as badges */}
              {c.id === "structure" && structure && (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {structure.bullish.orderBlocks + structure.bullish.sweeps + structure.bearish.orderBlocks + structure.bearish.sweeps === 0 ? (
                    <Badge tone="muted">{tp.noStructure}</Badge>
                  ) : (
                    <>
                      {structure.bullish.orderBlocks > 0 && <Badge tone="bull">{tp.obBelow(structure.bullish.orderBlocks)} · {tp.active}</Badge>}
                      {structure.bullish.sweeps > 0 && <Badge tone="bull">{tp.sweepsBelow(structure.bullish.sweeps)}</Badge>}
                      {structure.bearish.orderBlocks > 0 && <Badge tone="bear">{tp.obAbove(structure.bearish.orderBlocks)} · {tp.active}</Badge>}
                      {structure.bearish.sweeps > 0 && <Badge tone="bear">{tp.sweepsAbove(structure.bearish.sweeps)}</Badge>}
                    </>
                  )}
                </ul>
              )}
              {c.id === "emaLong" && emas && emas.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {emas.map((e) => (
                    <Badge key={e.period} tone={e.side === "above" ? "bull" : "bear"}>
                      {tp.ema(e.side, e.period)}
                    </Badge>
                  ))}
                </ul>
              )}

              {/* The engine's sentence (English), folded */}
              {c.sentence && (
                <details className="group mt-1.5">
                  <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-2xs text-fg-3 hover:text-fg-2 [&::-webkit-details-marker]:hidden">
                    <ChevronRight aria-hidden className="size-3 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                    {tp.details}
                    {c.reading && <span className="num ml-1 text-fg-3">· {c.reading}</span>}
                  </summary>
                  <p lang="en" className="mt-1 max-w-[68ch] text-xs leading-relaxed text-fg-2">
                    {c.sentence}
                  </p>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {atr && (
        <p className="mt-3 flex items-center gap-1.5 border-t border-line pt-3 text-xs text-fg-3">
          <span className="num">{tp.atr(atr.value)}</span>
          <InfoTip term="ATR">{t.tip.atr}</InfoTip>
        </p>
      )}
    </Panel>
  );
}
