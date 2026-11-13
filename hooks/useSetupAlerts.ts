"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { deleteFcmToken, fcmClientConfigured, fcmSupported, getFcmToken, onForegroundMessage } from "@/lib/firebase-client";
import { ALERT_TITLE, MIN_ALERT_RR, alertBody, isFreshTrigger } from "@/lib/alerts";
import type { Lang } from "@/lib/i18n/dictionary";
import type { NotificationSettings, NotificationSettingsPatch, TelegramLinkResponse } from "@/lib/notifications-api";
import type { ActiveSetup } from "@/lib/signal/setups/types";

const SENT_KEY = "gold-desk:alerted-setups";
/** This device's FCM token, so signing out can remove it from the server. */
const TOKEN_KEY = "gold-desk:fcm-token";
const TELEGRAM_POLL_MS = 3_000;

export type AlertPermission = NotificationPermission | "unsupported";
/** Push on this device: on, not yet, blocked by the user, impossible here, or not set up on the server. */
export type DeviceStatus = "on" | "off" | "blocked" | "unsupported" | "unavailable";

export interface SetupAlerts {
  /** The user's settings from the server; null while loading or signed out. */
  settings: NotificationSettings | null;
  /** The account may get alerts (Premium, or the owner). Without it the panel offers the upgrade. */
  premium: boolean;
  /** The bell: alerts on for this user (every device and Telegram). */
  enabled: boolean;
  permission: AlertPermission;
  device: DeviceStatus;
  /** A one-time Telegram link waiting for Start to be pressed. */
  telegramLink: TelegramLinkResponse | null;
  busy: boolean;
  /** The last change failed. */
  error: boolean;
  toggle: () => Promise<void>;
  registerDevice: () => Promise<void>;
  connectTelegram: () => Promise<void>;
  disconnectTelegram: () => Promise<void>;
}

function readSent(): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(SENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const storage = {
  get: () => {
    try {
      return window.localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (token: string | null) => {
    try {
      if (token) window.localStorage.setItem(TOKEN_KEY, token);
      else window.localStorage.removeItem(TOKEN_KEY);
    } catch {}
  },
};

const browserPermission = (): AlertPermission =>
  typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";

/** Asked from the click itself: browsers (Safari above all) only show the prompt for a user gesture. */
async function askPermission(): Promise<AlertPermission> {
  if (browserPermission() !== "default") return browserPermission();
  try {
    return await Notification.requestPermission();
  } catch {
    return browserPermission();
  }
}

/** Through the service worker where there is one (Android Chrome allows nothing else), else the page API. */
async function showNotification(title: string, body: string, tag: string): Promise<void> {
  const options: NotificationOptions = {
    body,
    tag, // the setup id: the same alert from the push service replaces this one instead of stacking
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    requireInteraction: true,
    data: { url: "/" },
  };
  const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  if (reg) await reg.showNotification(title, options);
  else new Notification(title, options);
}

const DISPATCH_RETRIES_MS = [5_000, 20_000, 60_000];

/**
 * The owner's broadcast of a new setup (/api/notifications/dispatch). The setup is already
 * marked as alerted on this device, so a failed send (network, or 502: nothing delivered) is
 * retried a few times here. The server sends each setup once, so a retry can't double it;
 * a refusal (4xx) isn't retried.
 */
function broadcast(api: <T>(path: string, method: string, body?: unknown) => Promise<T>, setup: ActiveSetup, attempt = 0) {
  api("/api/notifications/dispatch", "POST", { setup }).catch((err: { status?: number }) => {
    const refused = typeof err?.status === "number" && err.status >= 400 && err.status < 500 && err.status !== 429;
    const wait = DISPATCH_RETRIES_MS[attempt];
    if (!refused && wait !== undefined) window.setTimeout(() => broadcast(api, setup, attempt + 1), wait);
  });
}

/**
 * Trade alerts for the signed-in user: the bell (on/off for every channel, saved on the
 * server), Firebase push on this device, and the Telegram link.
 *
 * Sending happens on the server (lib/server/alert-dispatch.ts): the background job
 * (/api/cron/setup-alerts) broadcasts every new setup to all users with alerts on, by
 * Telegram and FCM, with the dashboard closed. This hook adds two things for an open
 * dashboard:
 *  - the moment a new setup starts running (the verdict going from "Саармаг (Хүлээх)" to
 *    Buy or Sell, or another setup while one is open), a notification right away on this
 *    device, tagged with the setup id so the push for the same setup replaces it instead of
 *    ringing twice;
 *  - on the owner's dashboard, the broadcast itself (/api/notifications/dispatch), so
 *    nobody waits for the next background run. The server sends each setup once.
 * Alerts are Premium only: the server refuses to switch them on otherwise, and
 * settings.premium = false makes the panel show the upgrade prompt.
 * Each setup rings once per device: its id is remembered, also while muted, so a reload,
 * a second tab or unmuting later stays quiet. A setup first seen long after it triggered
 * (isFreshTrigger) doesn't ring either.
 */
export function useSetupAlerts({
  current,
  running = [],
  paused = false,
  signedIn,
  signedOut,
  lang,
  getAccessToken,
}: {
  /** The verdict's setup (rings first). */
  current: ActiveSetup | null;
  /**
   * Every setup running now (the signal's `setups.active`): each new one rings too, also while the
   * locked one is still open, rather than waiting for it to reach its stop or target.
   */
  running?: ActiveSetup[];
  /** Nothing rings (the signal is on the delayed backup data, not the broker's real-time prices). */
  paused?: boolean;
  /** The full signal (with levels) is on screen. */
  signedIn: boolean;
  /** Definitely signed out (not just still loading): this device's push token is removed. */
  signedOut: boolean;
  lang: Lang;
  getAccessToken: () => Promise<string | null>;
}): SetupAlerts {
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [permission, setPermission] = useState<AlertPermission>("default");
  const [supported, setSupported] = useState<boolean | null>(null);
  const [deviceToken, setDeviceToken] = useState<string | null>(null);
  const [telegramLink, setTelegramLink] = useState<TelegramLinkResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const sentRef = useRef<string[] | null>(null);
  const registeredRef = useRef(false);

  const api = useCallback(
    async <T>(path: string, method: string, body?: unknown): Promise<T> => {
      const token = await getAccessToken();
      if (!token) throw new Error("signed out");
      const res = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!res.ok) throw Object.assign(new Error(`${path}: ${res.status}`), { status: res.status });
      return (await res.json()) as T;
    },
    [getAccessToken],
  );

  useEffect(() => {
    setPermission(browserPermission());
    setDeviceToken(storage.get());
    let cancelled = false;
    fcmSupported().then((ok) => !cancelled && setSupported(ok));
    return () => {
      cancelled = true;
    };
  }, []);

  // The user's settings, once signed in.
  useEffect(() => {
    if (!signedIn) {
      setSettings(null);
      setTelegramLink(null);
      registeredRef.current = false;
      return;
    }
    let cancelled = false;
    api<NotificationSettings>("/api/notifications", "GET")
      .then((s) => !cancelled && setSettings(s))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [signedIn, api]);

  const pushPossible = fcmClientConfigured && supported === true && settings?.push.available === true;

  /** Get this device's FCM token and save it for the signed-in user. */
  const register = useCallback(async () => {
    const token = await getFcmToken();
    if (!token) return;
    setSettings(await api<NotificationSettings>("/api/notifications/devices", "POST", { token }));
    storage.set(token);
    setDeviceToken(token);
  }, [api]);

  // Alerts on and permission given: (re-)register once per visit. FCM tokens rotate, and
  // this also moves a token another account registered in this browser to this user.
  useEffect(() => {
    if (!signedIn || !settings?.enabled || !pushPossible || permission !== "granted" || registeredRef.current) return;
    registeredRef.current = true;
    register().catch(() => {
      registeredRef.current = false;
    });
  }, [signedIn, settings?.enabled, pushPossible, permission, register]);

  // Signed out: this device stops getting the user's alerts.
  useEffect(() => {
    if (!signedOut) return;
    const token = storage.get();
    if (!token) return;
    storage.set(null);
    setDeviceToken(null);
    fetch("/api/notifications/devices", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .catch(() => {})
      .finally(() => void deleteFcmToken());
  }, [signedOut]);

  // Telegram and push messages are written in the dashboard's language.
  useEffect(() => {
    if (!signedIn || !settings || settings.lang === lang) return;
    api<NotificationSettings>("/api/notifications", "PATCH", { lang } satisfies NotificationSettingsPatch)
      .then(setSettings)
      .catch(() => {});
  }, [signedIn, settings, lang, api]);

  // Push messages that arrive while the dashboard is open and visible (Firebase leaves those to the page).
  useEffect(() => {
    if (!signedIn || !pushPossible) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    onForegroundMessage((payload) => {
      const title = payload.notification?.title ?? payload.data?.title;
      if (!title || browserPermission() !== "granted") return;
      const body = payload.notification?.body ?? payload.data?.body ?? "";
      showNotification(title, body, payload.data?.tag ?? "gold-desk-alert").catch(() => {});
    }).then((unsubscribe) => {
      if (cancelled) unsubscribe();
      else stop = unsubscribe;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [signedIn, pushPossible]);

  const run = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      setError(false);
      try {
        await work();
      } catch (err) {
        // Premium ended since the panel loaded: show the upgrade prompt instead of an error.
        if ((err as { status?: number }).status === 403) {
          await api<NotificationSettings>("/api/notifications", "GET")
            .then(setSettings)
            .catch(() => setError(true));
        } else setError(true);
      } finally {
        setBusy(false);
      }
    },
    [api],
  );

  const toggle = useCallback(async () => {
    if (!settings?.premium) return;
    const next = !settings.enabled;
    const p = next ? await askPermission() : permission;
    setPermission(p);
    await run(async () => {
      setSettings(await api<NotificationSettings>("/api/notifications", "PATCH", { enabled: next, lang } satisfies NotificationSettingsPatch));
      if (next && p === "granted" && pushPossible) {
        registeredRef.current = true;
        await register();
      }
    });
  }, [settings, permission, lang, pushPossible, api, register, run]);

  const registerDevice = useCallback(async () => {
    const p = await askPermission();
    setPermission(p);
    if (p !== "granted") return;
    registeredRef.current = true;
    await run(register);
  }, [register, run]);

  const connectTelegram = useCallback(async () => {
    // Opened inside the click, before any await: popup blockers allow nothing later.
    const tab = window.open("", "_blank");
    await run(async () => {
      try {
        const link = await api<TelegramLinkResponse>("/api/notifications/telegram", "POST");
        setTelegramLink(link);
        if (tab) {
          tab.opener = null;
          tab.location.href = link.url;
        }
      } catch (err) {
        tab?.close();
        throw err;
      }
    });
  }, [api, run]);

  const disconnectTelegram = useCallback(async () => {
    setTelegramLink(null);
    await run(async () => setSettings(await api<NotificationSettings>("/api/notifications/telegram", "DELETE")));
  }, [api, run]);

  // Waiting for Start in Telegram: check every few seconds, and as soon as the user comes back.
  const linked = settings?.telegram.linked ?? false;
  useEffect(() => {
    if (!telegramLink) return;
    if (linked) {
      setTelegramLink(null);
      return;
    }
    const expires = Date.parse(telegramLink.expiresAt);
    const check = () => {
      if (Date.now() > expires) return setTelegramLink(null);
      api<NotificationSettings>("/api/notifications", "GET")
        .then(setSettings)
        .catch(() => {});
    };
    const timer = window.setInterval(check, TELEGRAM_POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [telegramLink, linked, api]);

  // Latest values for the alert effect, without re-running it when they change.
  // The owner (settings.owner, from the server) broadcasts new setups from this dashboard.
  const live = useRef({ enabled: false, owner: false, api });
  useEffect(() => {
    live.current = { enabled: settings?.enabled ?? false, owner: settings?.owner ?? false, api };
  }, [settings?.enabled, settings?.owner, api]);

  // The verdict's setup and every other running one, each once.
  // Strict Trend setups only: Active / Range setups never ring or broadcast.
  const candidates = [...(current ? [current] : []), ...running.filter((s) => s.id !== current?.id)].filter((s) => s.pattern !== "range-bounce");
  const ids = candidates.map((s) => s.id).join(",");
  const latest = useRef(candidates);
  latest.current = candidates;
  // Wait for the settings: a setup seen before they arrive would be marked as done with
  // owner = false, and the owner's dashboard would never broadcast it.
  const ready = settings !== null;
  useEffect(() => {
    if (!signedIn || !ready || ids === "" || paused) return;
    if (sentRef.current === null) sentRef.current = readSent();
    for (const setup of latest.current) {
      if (sentRef.current.includes(setup.id)) continue; // once per setup
      sentRef.current = [setup.id, ...sentRef.current].slice(0, 100);
      try {
        window.localStorage.setItem(SENT_KEY, JSON.stringify(sentRef.current));
      } catch {}

      // Reward at least twice the risk, and new (a setup first seen long after it triggered stays quiet).
      // Both engines: Strict Trend and Active / Range setups alike.
      if (setup.levels.rewardToRisk < MIN_ALERT_RR || !isFreshTrigger(setup, Date.now())) continue;
      const now = live.current;
      if (now.enabled && browserPermission() === "granted") {
        showNotification(ALERT_TITLE, alertBody(setup), setup.id).catch(() => {
          // Blocked by the OS or browser: the push and Telegram still go out.
        });
      }
      // The owner's dashboard broadcasts to everyone, whatever its own bell says.
      if (now.owner) broadcast(now.api, setup);
    }
    // Only new setup ids (once the settings are in) matter here; the rest is read from refs.
  }, [ids, signedIn, ready, paused]);

  const device: DeviceStatus =
    !fcmClientConfigured || settings?.push.available === false
      ? "unavailable"
      : supported === false || permission === "unsupported"
        ? "unsupported"
        : permission === "denied"
          ? "blocked"
          : deviceToken && permission === "granted"
            ? "on"
            : "off";

  return {
    settings,
    premium: settings?.premium ?? false,
    enabled: settings?.enabled ?? false,
    permission,
    device,
    telegramLink,
    busy,
    error,
    toggle,
    registerDevice,
    connectTelegram,
    disconnectTelegram,
  };
}
