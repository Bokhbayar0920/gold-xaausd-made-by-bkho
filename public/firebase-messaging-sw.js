/*
 * Firebase Cloud Messaging service worker: receives trade alerts while Gold Desk is
 * closed or in the background.
 *
 * Registered by lib/firebase-client.ts under Firebase's own scope
 * (/firebase-cloud-messaging-push-scope), so it lives next to the app's main worker
 * (sw.js) instead of replacing it. The Firebase web config arrives in this script's URL
 * (?apiKey=…&projectId=…): a service worker can't read the app's build-time settings,
 * and the config is public anyway.
 *
 * The server sends each alert with a `webpush.notification` (title, body, tag, icon) and
 * a click link, so the Firebase SDK shows it and opens Gold Desk when tapped. The tag is
 * the setup id: a device that also gets the alert from the open dashboard shows one.
 *
 * Firebase's compat build is loaded from Google's CDN, pinned to the version in
 * package.json ("firebase").
 */
/* global firebase, importScripts */
importScripts("https://www.gstatic.com/firebasejs/13.2.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/13.2.0/firebase-messaging-compat.js");

const params = new URLSearchParams(self.location.search);
firebase.initializeApp({
  apiKey: params.get("apiKey"),
  authDomain: params.get("authDomain"),
  projectId: params.get("projectId"),
  messagingSenderId: params.get("messagingSenderId"),
  appId: params.get("appId"),
});

const messaging = firebase.messaging();

// Data-only messages (no `notification` block) still get shown, the same way.
messaging.onBackgroundMessage((payload) => {
  if (payload.notification) return; // the SDK already shows these
  const data = payload.data || {};
  if (!data.title) return;
  self.registration.showNotification(data.title, {
    body: data.body || "",
    tag: data.tag || "gold-desk-alert",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    requireInteraction: true,
    data: { url: data.url || "/" },
  });
});

self.addEventListener("notificationclick", (event) => {
  // Notifications the SDK showed carry their own link; this handles the data-only ones.
  if (!event.notification.data || !event.notification.data.url) return;
  event.notification.close();
  const target = new URL(event.notification.data.url, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      return open ? open.focus() : self.clients.openWindow(target);
    })(),
  );
});
