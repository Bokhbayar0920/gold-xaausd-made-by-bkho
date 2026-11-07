"use client";

import { Languages } from "lucide-react";
import { cn } from "@/lib/cn";
import { DICTIONARIES, LANGS } from "@/lib/i18n/dictionary";
import { useI18n } from "./LanguageProvider";

/** EN / MN switch for the header. Each option is labelled in its own language for screen readers. */
export function LanguageToggle({ className }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <Languages aria-hidden className="hidden size-3.5 text-fg-3 sm:block" />
      <div role="radiogroup" aria-label={t.language} className="flex rounded-md bg-raised p-0.5">
        {LANGS.map((l) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={lang === l}
            aria-label={DICTIONARIES[l].langName}
            lang={l}
            onClick={() => setLang(l)}
            className={cn(
              "rounded px-2.5 py-1.5 text-2xs font-semibold tracking-wide uppercase transition-colors sm:px-2 sm:py-0.5",
              lang === l ? "bg-line-strong text-fg" : "text-fg-3 hover:text-fg-2",
            )}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
