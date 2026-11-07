"use client";

import { OctagonX, ShieldAlert, ShieldCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import type { RiskLevel } from "@/lib/types";

/* Thresholds match riskLevelFor() in lib/risk.ts. Labels come from the dictionary. */
export const RISK_LEVELS: {
  key: RiskLevel;
  from: number;
  to: number;
  bg: string;
  text: string;
  Icon: LucideIcon;
}[] = [
  { key: "low", from: 0, to: 30, bg: "bg-bull", text: "text-bull", Icon: ShieldCheck },
  { key: "medium", from: 30, to: 50, bg: "bg-risk", text: "text-risk", Icon: ShieldAlert },
  { key: "high", from: 50, to: 70, bg: "bg-serious", text: "text-serious", Icon: TriangleAlert },
  { key: "extreme", from: 70, to: 100, bg: "bg-bear", text: "text-bear", Icon: OctagonX },
];

/** Style and translated label for a risk level. */
export function useRiskStyle() {
  const { t } = useI18n();
  return (level: RiskLevel) => ({ ...RISK_LEVELS.find((l) => l.key === level)!, label: t.risk.level[level] });
}

/** Icon + word + score. Used wherever a risk level is named. */
export function RiskBadge({ level, score, className }: { level: RiskLevel; score?: number; className?: string }) {
  const { t } = useI18n();
  const s = useRiskStyle()(level);
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-semibold", s.text, className)}>
      <s.Icon aria-hidden className="size-4 shrink-0" />
      {t.risk.badge(s.label)}
      {score !== undefined && <span className="num text-xs font-normal text-fg-3">{score}/100</span>}
    </span>
  );
}

/**
 * Four-band meter. Position, label and icon all carry the level, so it
 * reads without color. Band widths match their score ranges.
 */
export function RiskMeter({ score, level }: { score: number; level: RiskLevel }) {
  const { t } = useI18n();
  const clamped = Math.min(100, Math.max(0, score));
  return (
    <div>
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        aria-valuetext={t.risk.meter(t.risk.level[level], clamped)}
        className="relative pt-2.5"
      >
        {/* Needle */}
        <div
          aria-hidden
          className="absolute top-0 -ml-[5px] size-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-fg transition-[left] duration-500 motion-reduce:transition-none"
          style={{ left: `${clamped}%` }}
        />
        <div className="flex gap-0.5">
          {RISK_LEVELS.map((l) => (
            <div
              key={l.key}
              className={cn("h-2 rounded-[2px]", l.bg, l.key === level ? "opacity-100" : "opacity-20")}
              style={{ width: `${l.to - l.from}%` }}
            />
          ))}
        </div>
      </div>
      <div className="mt-1.5 flex gap-0.5" aria-hidden>
        {RISK_LEVELS.map((l) => (
          <span
            key={l.key}
            className={cn("text-2xs", l.key === level ? "font-semibold text-fg" : "text-fg-3")}
            style={{ width: `${l.to - l.from}%` }}
          >
            {t.risk.level[l.key]}
          </span>
        ))}
      </div>
    </div>
  );
}
