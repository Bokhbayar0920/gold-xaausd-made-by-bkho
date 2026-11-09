/**
 * Firebase Cloud Messaging in the browser: permission, this device's FCM
 * token, and messages that arrive while the dashboard is open.
 *
 * The Firebase web config is public by design (it identifies the project; the
 * server's service account is what can send). The SDK is imported on demand,
 * so pages that never turn alerts on don't download it.
 *
 * Background messages are handled by public/firebase-messaging-sw.js, which
 * is registered here with the config in its URL (a service worker can't read
 * build-time env vars) under Firebase's own scope, so it doesn't replace the
 * app's main worker (public/sw.js).
 */
import type { MessagePayload } from "firebase/messaging";

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
};
const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "";

export const fcmClientConfigured = Object.values(config).every(Boolean) && VAPID_KEY.length > 40;

const SW_URL = "/firebase-messaging-sw.js";
const SW_SCOPE = "/firebase-cloud-messaging-push-scope";

async function load() {
  if (!fcmClientConfigured || typeof window === "undefined") return null;
  const [{ getApps, initializeApp }, messaging] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  if (!(await messaging.isSupported())) return null;
  const app = getApps().find((a) => a.name === "gold-desk") ?? initializeApp(config, "gold-desk");
  return { sdk: messaging, messaging: messaging.getMessaging(app) };
}

/** Whether this browser can receive FCM pushes (and the app is configured for it). */
export async function fcmSupported(): Promise<boolean> {
  try {
    return (await load()) !== null;
  } catch {
    return false;
  }
}

/** This device's FCM token (registers the messaging service worker). Needs notification permission. */
export async function getFcmToken(): Promise<string | null> {
  const fcm = await load();
  if (!fcm || Notification.permission !== "granted") return null;
  const registration = await navigator.serviceWorker.register(`${SW_URL}?${new URLSearchParams(config)}`, { scope: SW_SCOPE });
  return fcm.sdk.getToken(fcm.messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
}

/** Forget this device's token at Firebase (after it's removed from our database). */
export async function deleteFcmToken(): Promise<void> {
  const fcm = await load();
  if (fcm) await fcm.sdk.deleteToken(fcm.messaging).catch(() => false);
}

/** Messages that arrive while the dashboard is open (Firebase doesn't show those itself). */
export async function onForegroundMessage(handler: (payload: MessagePayload) => void): Promise<() => void> {
  const fcm = await load();
  return fcm ? fcm.sdk.onMessage(fcm.messaging, handler) : () => {};
}
