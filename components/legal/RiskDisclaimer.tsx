"use client";

import { Scale } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";

/**
 * What Gold Desk is (automated technical analytics, not personalized advice), the risk of trading
 * XAUUSD, and the user's responsibility for their local rules. Shown on the dashboard footer, the
 * pricing page and the sign-up step.
 *   full     heading and all three paragraphs (pricing page, dashboard footer)
 *   compact  one paragraph (sign-up dialog, small spaces)
 */
export function RiskDisclaimer({ variant = "full", className }: { variant?: "full" | "compact"; className?: string }) {
  const { t } = useI18n();
  const l = t.legal;
  if (variant === "compact") {
    return (
      <p role="note" className={cn("flex items-start gap-2 text-xs leading-relaxed text-fg-3", className)}>
        <Scale aria-hidden className="mt-0.5 size-3.5 shrink-0 text-risk" />
        <span>
          {l.short}{" "}
          <Link href="/terms" target="_blank" className="underline underline-offset-2 hover:text-fg">
            Terms
          </Link>
          {" · "}
          <Link href="/privacy" target="_blank" className="underline underline-offset-2 hover:text-fg">
            Privacy
          </Link>
        </span>
      </p>
    );
  }
  return (
    <aside aria-labelledby="risk-disclaimer-title" className={cn("rounded-xl border border-risk/30 bg-risk/5 px-4 py-4 sm:px-5", className)}>
      <h2 id="risk-disclaimer-title" className="flex items-center gap-2 text-sm font-semibold text-risk">
        <Scale aria-hidden className="size-4 shrink-0" />
        {l.title}
      </h2>
      <div className="mt-2 space-y-2 text-xs leading-relaxed text-fg-2">
        <p>{l.tool}</p>
        <p>{l.risk}</p>
        <p>{l.jurisdiction}</p>
      </div>
      <p className="mt-3 flex gap-4 text-2xs text-fg-3">
        <Link href="/terms" className="underline-offset-2 hover:text-fg hover:underline">
          Terms of use
        </Link>
        <Link href="/privacy" className="underline-offset-2 hover:text-fg hover:underline">
          Privacy policy
        </Link>
      </p>
    </aside>
  );
}
