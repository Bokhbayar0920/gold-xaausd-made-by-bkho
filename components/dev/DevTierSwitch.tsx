"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";

const COOKIE = "gd_preview_tier"; // read by lib/server/tier.ts, outside production only

function readCookie(): string {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-z]+)`));
  return m ? m[1] : "";
}

/**
 * Development only: preview the dashboard as Free or Premium without changing an account. Sets the
 * cookie the server honours outside production (lib/server/tier.ts) and reloads. Renders nothing in
 * a production build, where the server ignores the cookie anyway.
 */
export function DevTierSwitch() {
  const { t } = useI18n();
  const [value, setValue] = useState(() => (typeof document === "undefined" ? "" : readCookie()));
  if (process.env.NODE_ENV === "production") return null;
  return (
    <label className="flex items-center gap-2 text-2xs text-fg-3">
      {t.tier.devPreview}
      <select
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          document.cookie = next ? `${COOKIE}=${next}; path=/; SameSite=Lax` : `${COOKIE}=; path=/; max-age=0; SameSite=Lax`;
          window.location.reload();
        }}
        className="rounded border border-line bg-canvas px-1.5 py-0.5 text-2xs text-fg-2"
      >
        <option value="">{t.tier.devAuto}</option>
        <option value="free">{t.tier.free}</option>
        <option value="premium">{t.tier.premium}</option>
      </select>
    </label>
  );
}
