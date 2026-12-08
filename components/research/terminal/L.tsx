"use client";

import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import { pt, type PanelKey } from "@/lib/deep-panel-text";
import { REGISTRY_CLASS, STATUS_CLASS } from "@/lib/deep-research-view";

/** A fixed label of the page in the reader's language (see lib/deep-panel-text.ts). */
export function L({ k, a = [] }: { k: PanelKey; a?: (string | number)[] }) {
  const { lang } = useI18n();
  return <>{pt(lang, k, ...a)}</>;
}

export function Badge({ status }: { status: string }) {
  const { lang } = useI18n();
  const key = `status.${status}` as PanelKey;
  const help = `help.${status}` as PanelKey;
  return (
    <span title={pt(lang, help)} className={cn("inline-block rounded border px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wider", STATUS_CLASS[status] ?? STATUS_CLASS.ok)}>
      {pt(lang, key)}
    </span>
  );
}

export function RegistryBadge({ status }: { status: string }) {
  const { lang } = useI18n();
  return (
    <span className={cn("inline-block rounded border px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wider", REGISTRY_CLASS[status] ?? REGISTRY_CLASS.admitted)}>
      {pt(lang, `reg.${status}` as PanelKey)}
    </span>
  );
}

/** "3 ok · 2 missing (of 6 timeframes)" in the reader's language. */
export function Summary({ counts, total, perTimeframe }: { counts: Record<string, number>; total: number; perTimeframe: boolean }) {
  const { lang } = useI18n();
  const parts = (["ok", "partial", "missing", "withheld-terms"] as const).filter((k) => counts[k]).map((k) => `${counts[k]} ${pt(lang, `status.${k}` as PanelKey)}`);
  return <>{parts.join(" · ")}{perTimeframe ? pt(lang, "ofTimeframes", total) : ""}</>;
}
