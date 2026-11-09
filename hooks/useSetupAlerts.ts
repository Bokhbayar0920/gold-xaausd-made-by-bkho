"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ALERT_TITLE, MIN_ALERT_RR, alertBody, isFreshTrigger } from "@/lib/alerts";
import type { Lang } from "@/lib/i18n/dictionary";
import type { LockedSetup } from "./useLockedSetup";

const PREF_KEY = "gold-desk:alerts";
const SENT_KEY = "gold-desk:alerted-setups";

export type AlertPermission = NotificationPermission | "unsupported";

export interface SetupAlerts {
  /** The user's switch (the bell). */
  enabled: boolean;
  /** This device is subscribed to Web Push: alerts arrive even with the dashboard closed. */
  push: boolean;
  /** Browser notification permission. */
  permission: AlertPermission;
  /** Whether this user also gets Telegram messages (owner, and the server has a bot set up). */
  telegram: boolean;
  /** Mute, or enable (asking for notification permission the first time). */
  toggle: () => Promise<void>;
}

function readSent(): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(SENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

const urlBase64ToBytes = (b64: string) => {
  const padded = (b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

/**
 * Subscribe this device to Web Push (on) or remove it (off). Needs the service worker
 * (production builds) and the server's VAPID key. Returns whether the device is subscribed.
 */
async function syncPush(on: boolean, token: string | null, lang: Lang): Promise<boolean> {
  if (!VAPID_PUBLIC_KEY || !("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return false;
  let sub = await reg.pushManager.getSubscription();
  if (!on) {
    if (sub) {
      await fetch("/api/push/subscribe", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    return false;
  }
  if (!token || Notification.permission !== "granted") return false;
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(VAPID_PUBLIC_KEY) });
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ subscription: sub.toJSON(), lang }),
  });
  return res.ok;
}

const browserPermission = (): AlertPermission =>
  typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";

/** Through the service worker where there is one (Android Chrome allows nothing else), else the page API. */
async function showNotification(setup: LockedSetup): Promise<void> {
  const options: NotificationOptions = {
    body: alertBody(setup),
    tag: setup.id, // a repeat replaces instead of stacking
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    requireInteraction: true,
    data: { url: "/" },
  };
  const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  if (reg) await reg.showNotification(ALERT_TITLE, options);
  else new Notification(ALERT_TITLE, options);
}

/**
 * Alerts for a new trade setup: a browser/mobile notification and, for the
 * owner, a Telegram message.
 *
 * The trigger is the moment a setup gets locked (hooks/useLockedSetup.ts):
 * that only happens when nothing was locked before, i.e. the dashboard goes
 * from "Саармаг (Хүлээх)" to Buy or Sell, and every setup already has reward
 * at least twice the risk. Each setup alerts once: its id is remembered on
 * this device, also while muted, so unmuting later doesn't ring for a setup
 * that's already running, and a reload or a second tab stays quiet. A setup
 * first seen long after it triggered (isFreshTrigger) doesn't ring either.
 *
 * With the dashboard closed, the background job (/api/cron/setup-alerts, run by the price
 * relay's cron) sends the same alert by Telegram and Web Push. Turning the bell on
 * subscribes this device to Web Push; muting or signing out removes it.
 */
export function useSetupAlerts({
  locked,
  signedIn,
  signedOut,
  lang,
  getAccessToken,
}: {
  locked: LockedSetup | null;
  /** The full signal (with levels) is on screen. */
  signedIn: boolean;
  /** Definitely signed out (not just still loading): a subscribed device stops getting alerts. */
  signedOut: boolean;
  lang: Lang;
  getAccessToken: () => Promise<string | null>;
}): SetupAlerts {
  const [enabled, setEnabled] = useState(false);
  const [push, setPush] = useState(false);
  const [permission, setPermission] = useState<AlertPermission>("default");
  const [telegram, setTelegram] = useState(false);
  const sentRef = useRef<string[] | null>(null);

  useEffect(() => {
    try {
      setEnabled(window.localStorage.getItem(PREF_KEY) === "on");
    } catch {
      // Storage blocked: alerts start muted.
    }
    setPermission(browserPermission());
  }, []);

  // Does the server send this user Telegram alerts? (Owner only, and only with a bot configured.)
  useEffect(() => {
    if (!signedIn) {
      setTelegram(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const token = await getAccessToken();
        if (!token) return;
        const res = await fetch("/api/telegram-alert", { headers: { Authorization: `Bearer ${token}` } });
        const body = (await res.json().catch(() => null)) as { configured?: boolean } | null;
        if (!cancelled) setTelegram(res.ok && body?.configured === true);
      } catch {
        if (!cancelled) setTelegram(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn, getAccessToken]);

  // Keep this device's Web Push subscription in line with the bell, the sign-in and the language.
  useEffect(() => {
    if (!signedIn && !signedOut) return; // still loading: change nothing yet
    let cancelled = false;
    (async () => {
      const on = enabled && signedIn && permission === "granted";
      const token = on ? await getAccessToken() : null;
      const ok = await syncPush(on, token, lang).catch(() => false);
      if (!cancelled) setPush(ok);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, signedIn, signedOut, permission, lang, getAccessToken]);

  const toggle = useCallback(async () => {
    if (enabled) {
      setEnabled(false);
      try {
        window.localStorage.setItem(PREF_KEY, "off");
      } catch {}
      return;
    }
    // Asked from the click itself: browsers only show the prompt for a user gesture.
    let p = browserPermission();
    if (p === "default") {
      try {
        p = await Notification.requestPermission();
      } catch {
        p = browserPermission();
      }
    }
    setPermission(p);
    setEnabled(true);
    try {
      window.localStorage.setItem(PREF_KEY, "on");
    } catch {}
  }, [enabled]);

  // Latest values for the alert effect, without re-running it when they change.
  const live = useRef({ enabled, permission, telegram, lang, getAccessToken });
  useEffect(() => {
    live.current = { enabled, permission, telegram, lang, getAccessToken };
  }, [enabled, permission, telegram, lang, getAccessToken]);

  const id = locked?.id ?? null;
  useEffect(() => {
    if (!locked || !signedIn) return;
    if (sentRef.current === null) sentRef.current = readSent();
    if (sentRef.current.includes(locked.id)) return; // once per setup
    sentRef.current = [locked.id, ...sentRef.current].slice(0, 100);
    try {
      window.localStorage.setItem(SENT_KEY, JSON.stringify(sentRef.current));
    } catch {}

    const now = live.current;
    if (!now.enabled || locked.levels.rewardToRisk < MIN_ALERT_RR || !isFreshTrigger(locked, Date.now())) return;

    if (now.permission === "granted") {
      showNotification(locked).catch(() => {
        // Blocked by the OS or browser: Telegram (below) still goes out.
      });
    }
    if (now.telegram) {
      (async () => {
        const token = await now.getAccessToken();
        if (!token) return;
        await fetch("/api/telegram-alert", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ setup: locked, lang: now.lang }),
        }).catch(() => {});
      })();
    }
    // Only a new setup id matters here; the rest is read from `live`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, signedIn]);

  return { enabled, push, permission, telegram, toggle };
}
