"use client";

import { Bell, BellOff, BellRing } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import type { SetupAlerts } from "@/hooks/useSetupAlerts";
import { cn } from "@/lib/cn";

/**
 * 🔔 Mute / enable trade alerts. On: a notification (and a Telegram message
 * for the owner, when the server has a bot) the moment a new setup appears.
 * The label says which channels are live, and why the browser one isn't.
 */
export function AlertToggle({ alerts, className }: { alerts: SetupAlerts; className?: string }) {
  const { t } = useI18n();
  const a = t.alerts;
  const { enabled, permission, telegram } = alerts;
  const browserOk = permission === "granted";
  const live = enabled && (browserOk || telegram);
  const Icon = !enabled ? BellOff : live ? BellRing : Bell;

  const channels = [browserOk && (alerts.push ? a.push : a.browser), telegram && a.telegram].filter(Boolean).join(" + ");
  const status = !enabled
    ? a.muted
    : permission === "denied"
      ? telegram
        ? a.blockedTelegram
        : a.blocked
      : permission === "unsupported"
        ? telegram
          ? a.unsupportedTelegram
          : a.unsupported
        : channels
          ? a.onVia(channels)
          : a.waiting;

  return (
    <button
      type="button"
      onClick={() => void alerts.toggle()}
      aria-pressed={enabled}
      title={`${enabled ? a.mute : a.enable} · ${status}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors",
        live
          ? "border-risk/40 bg-risk/15 text-risk hover:bg-risk/25"
          : enabled
            ? "border-line-strong bg-raised text-fg-2 hover:text-fg"
            : "border-line bg-raised text-fg-3 hover:text-fg-2",
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      <span className="sr-only sm:not-sr-only">{enabled ? a.on : a.off}</span>
      <span className="sr-only">: {status}</span>
    </button>
  );
}
