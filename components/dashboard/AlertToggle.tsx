"use client";

/**
 * 🔔 Trade alerts. The bell shows whether alerts are on; it opens a small panel with the
 * on/off switch (saved on the server, for every channel), push on this device, and the
 * Telegram link. Alerts are Premium only: for other accounts the panel explains that and
 * links to the upgrade page (NEXT_PUBLIC_UPGRADE_URL), or says to contact the admin.
 *
 * The panel is portalled to <body> with fixed positioning, because the dashboard grid
 * clips overflow (same as components/ui/InfoTip.tsx).
 */
import { Bell, BellOff, BellRing, Crown, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/components/i18n/LanguageProvider";
import type { SetupAlerts } from "@/hooks/useSetupAlerts";
import { cn } from "@/lib/cn";

/** Dispatched on window to open the panel from elsewhere (the site menu's "Alerts & Telegram"). */
export const OPEN_ALERTS_EVENT = "gold-desk:open-alerts";

const WIDTH = 288; // px, matches w-72
const GAP = 6;
const MARGIN = 8;

/** Where "Upgrade to Premium" leads (a pricing or checkout page). Unset: the panel says to contact the admin. */
const UPGRADE_URL = /^https?:\/\//.test(process.env.NEXT_PUBLIC_UPGRADE_URL ?? "") ? process.env.NEXT_PUBLIC_UPGRADE_URL! : null;

/** A command to send by hand, with a copy button. */
function CopyCommand({ text, copy, copied }: { text: string; copy: string; copied: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-1.5">
      <code className="num min-w-0 flex-1 truncate rounded bg-raised px-2 py-1 text-2xs text-fg select-all">{text}</code>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard
            ?.writeText(text)
            .then(() => {
              setDone(true);
              window.setTimeout(() => setDone(false), 1500);
            })
            .catch(() => {})
        }
        className={actionClass}
      >
        {done ? copied : copy}
      </button>
    </div>
  );
}

const actionClass =
  "inline-flex items-center rounded-md border border-line-strong bg-raised px-2 py-1 text-xs text-fg-2 transition-colors hover:text-fg disabled:opacity-50";

export function AlertToggle({ alerts, className }: { alerts: SetupAlerts; className?: string }) {
  const { t } = useI18n();
  const a = t.alerts;
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const { settings, enabled, device, telegramLink, busy } = alerts;
  const telegramOn = enabled && settings?.telegram.linked === true;
  const live = enabled && (device === "on" || telegramOn);
  const Icon = !enabled ? BellOff : live ? BellRing : Bell;

  const close = useCallback((refocus = false) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  }, []);

  // Opened from the site menu: bring the bell into view, then open the panel next to it.
  useEffect(() => {
    const onOpen = () => {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      buttonRef.current?.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
      window.setTimeout(() => setOpen(true), smooth ? 350 : 0);
    };
    window.addEventListener(OPEN_ALERTS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ALERTS_EVENT, onOpen);
  }, []);

  // Below the button (above when there's no room), right edges lined up; kept inside the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = buttonRef.current?.getBoundingClientRect();
      if (!b) return;
      const height = panelRef.current?.offsetHeight ?? 0;
      const left = Math.min(Math.max(MARGIN, b.right - WIDTH), window.innerWidth - WIDTH - MARGIN);
      const below = b.bottom + GAP;
      const above = b.top - GAP - height;
      const top = below + height <= window.innerHeight - MARGIN || above < MARGIN ? below : above;
      setPos({ left, top: Math.max(MARGIN, Math.min(top, window.innerHeight - MARGIN - height)) });
    };
    place();
    panelRef.current?.querySelector<HTMLElement>("button, a")?.focus();
    // The content changes height (loading, Telegram states): place it again.
    const resized = new ResizeObserver(place);
    if (panelRef.current) resized.observe(panelRef.current);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      resized.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  // Escape, or a tap anywhere else, closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close(true);
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!buttonRef.current?.contains(target) && !panelRef.current?.contains(target)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open, close]);

  const deviceText =
    device === "on"
      ? a.deviceOn
      : device === "blocked"
        ? a.deviceBlocked
        : device === "unsupported"
          ? a.deviceUnsupported
          : device === "unavailable"
            ? a.deviceUnavailable
            : a.deviceOff;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-haspopup="dialog"
        title={a.open}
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
        <span className="sr-only">: {a.open}</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={id}
            role="dialog"
            aria-label={a.title}
            style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: WIDTH }}
            className="motion-popover fixed z-50 max-h-[calc(100dvh-16px)] overflow-y-auto rounded-md border border-line-strong bg-panel text-left text-xs text-fg shadow-lg shadow-black/40"
          >
            <div className="flex items-center justify-between border-b border-line px-3 py-2">
              <span className="font-medium">{a.title}</span>
              <button type="button" onClick={() => close(true)} aria-label={a.close} className="text-fg-3 hover:text-fg">
                <X aria-hidden className="size-3.5" />
              </button>
            </div>

            {!settings ? (
              <div className="flex justify-center px-3 py-4 text-fg-3">
                <Loader2 aria-hidden className="size-4 animate-spin" />
              </div>
            ) : !settings.premium ? (
              <div className="px-3 py-3">
                <div className="flex items-center gap-1.5 font-medium text-risk">
                  <Crown aria-hidden className="size-3.5" />
                  {a.premiumTitle}
                </div>
                <p className="mt-1 leading-relaxed text-fg-2">{a.premiumHint}</p>
                {UPGRADE_URL ? (
                  <a
                    href={UPGRADE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-risk/40 bg-risk/15 px-2 py-1 text-xs text-risk transition-colors hover:bg-risk/25"
                  >
                    <Crown aria-hidden className="size-3.5" />
                    {a.upgrade}
                  </a>
                ) : (
                  <p className="mt-2 leading-relaxed text-fg-3">{a.upgradeContact}</p>
                )}
              </div>
            ) : (
              <div className="divide-y divide-line">
                {/* Master switch */}
                <div className="flex items-start justify-between gap-3 px-3 py-2.5">
                  <div>
                    <div className="font-medium">{a.master}</div>
                    <p className="mt-0.5 leading-relaxed text-fg-3">{a.masterHint}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={a.master}
                    disabled={busy}
                    onClick={() => void alerts.toggle()}
                    className={cn(
                      "relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-50",
                      enabled ? "border-risk/60 bg-risk/40" : "border-line-strong bg-raised",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "absolute top-0.5 size-3.5 rounded-full transition-all",
                        enabled ? "left-[18px] bg-risk" : "left-0.5 bg-fg-3",
                      )}
                    />
                  </button>
                </div>

                {/* This device (FCM push) */}
                <div className={cn("px-3 py-2.5", !enabled && "opacity-60")}>
                  <div className="font-medium">{a.device}</div>
                  <p className={cn("mt-0.5 leading-relaxed", device === "on" ? "text-bull" : "text-fg-3")}>{deviceText}</p>
                  {enabled && device === "off" && (
                    <button type="button" disabled={busy} onClick={() => void alerts.registerDevice()} className={cn(actionClass, "mt-2")}>
                      {a.deviceRegister}
                    </button>
                  )}
                </div>

                {/* Telegram */}
                <div className={cn("px-3 py-2.5", !enabled && "opacity-60")}>
                  <div className="font-medium">{a.telegram}</div>
                  {!settings.telegram.available ? (
                    <p className="mt-0.5 text-fg-3">{a.telegramUnavailable}</p>
                  ) : settings.telegram.linked ? (
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="text-bull">{a.telegramLinked(settings.telegram.username)}</span>
                      <button type="button" disabled={busy} onClick={() => void alerts.disconnectTelegram()} className={actionClass}>
                        {a.telegramDisconnect}
                      </button>
                    </div>
                  ) : telegramLink ? (
                    <div className="mt-1 space-y-2">
                      <p className="leading-relaxed text-fg-3">{a.telegramWaiting}</p>
                      <a href={telegramLink.url} target="_blank" rel="noopener noreferrer" className={actionClass}>
                        {a.telegramOpen}
                      </a>
                      <p className="pt-1 leading-relaxed text-fg-3">{a.telegramManual}</p>
                      <CopyCommand text={`/connect ${telegramLink.code}`} copy={a.copy} copied={a.copied} />
                    </div>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => void alerts.connectTelegram()} className={cn(actionClass, "mt-2")}>
                      {a.telegramConnect}
                    </button>
                  )}
                </div>

                {alerts.error && (
                  <p role="alert" className="px-3 py-2 text-bear">
                    {a.failed}
                  </p>
                )}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
