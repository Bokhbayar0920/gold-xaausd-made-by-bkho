"use client";

import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import type { Bias } from "@/lib/types";

const BIAS = {
  bullish: { Icon: TrendingUp, className: "text-bull" },
  bearish: { Icon: TrendingDown, className: "text-bear" },
  neutral: { Icon: Minus, className: "text-fg-2" },
} as const;

/** Bias is always icon + word, never color alone. */
export function BiasTag({ bias, className }: { bias: Bias; className?: string }) {
  const { t } = useI18n();
  const { Icon, className: tone } = BIAS[bias];
  const label = t.bias[bias];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", tone, className)}>
      <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} />
      {label}
    </span>
  );
}
