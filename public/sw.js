/*
 * Gold Desk service worker. Hand-written, no build step (public/ is served as-is).
 *
 * What it caches, and what it must never cache:
 *   - /_next/static/*  JS, CSS and fonts. Their names contain a content hash, so a cached
 *                      copy can never be out of date: cache first, then network.
 *   - /icons/*         App icons: served from cache, refreshed in the background.
 *   - Pages (HTML)     Never cached. Always from the network, so a new deployment is live
 *                      on the next open. When offline, /offline.html is shown instead.
 *   - /api/*           Never touched: prices, signals, sign-in and trades must be live.
 *   - Other origins    Never touched: Supabase, Finnhub, Yahoo go straight to the network.
 *   - Non-GET          Never touched (POST /api/trade in particular).
 *
 * Bump VERSION to drop every old cache on the next visit.
 */
const VERSION = "v1";
const STATIC_CACHE = `gold-desk-static-${VERSION}`;
const SHELL_CACHE = `gold-desk-shell-${VERSION}`;
const OFFLINE_URL = "/offline.html";
const SHELL = [OFFLINE_URL, "/icons/icon-192.png", "/icons/icon-512.png"];
/** Hashed assets pile up across deployments; keep the newest this many. */
const MAX_STATIC_ENTRIES = 150;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      // Pages aren't cached, so a new worker can take over right away without mixing versions.
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, SHELL_CACHE]);
      for (const key of await caches.keys()) {
        if (key.startsWith("gold-desk-") && !keep.has(key)) await caches.delete(key);
      }
      // Lets page requests start while the worker boots, so it never slows navigation down.
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkOrOffline(event));
  } else if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  } else if (url.pathname.startsWith("/icons/")) {
    event.respondWith(staleWhileRevalidate(request, event));
  }
  // Everything else: the browser's normal network handling.
});

async function networkOrOffline(event) {
  try {
    const preloaded = await event.preloadResponse;
    return preloaded || (await fetch(event.request));
  } catch {
    const offline = await caches.match(OFFLINE_URL, { cacheName: SHELL_CACHE });
    return offline || new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    await cache.put(request, response.clone());
    trim(cache);
  }
  return response;
}

async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => hit);
  if (hit) {
    event.waitUntil(refresh);
    return hit;
  }
  return refresh;
}

/*
 * Trade alerts. The open dashboard shows them through this worker (hooks/useSetupAlerts.ts;
 * Android Chrome allows nothing else), and the server pushes them here when the dashboard
 * is closed (lib/server/alert-dispatch.ts). Both use the setup id as the tag, so a device
 * that gets both shows one. Tapping one focuses an open dashboard, or opens it.
 */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "XAU/USD Trade Alert", {
      body: data.body || "",
      tag: data.tag || "gold-desk-alert",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      requireInteraction: true,
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) return open.focus();
      return self.clients.openWindow(target);
    })(),
  );
});

/** Drop the oldest entries beyond the limit (cache keys come back in insertion order). */
async function trim(cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_STATIC_ENTRIES))) await cache.delete(key);
}
