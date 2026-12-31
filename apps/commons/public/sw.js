/* Commons service worker (real time TDD, "PWA and push"; FRD FR-57, FR-60, FR-62).
 *
 * - Caches only the app shell's static files (hashed /_next/static assets and
 *   the icons) and the offline page. Never /api/*, never a signed-in page's
 *   HTML, never message content.
 * - Pages come from the network; when it is unreachable, the offline page.
 * - A new version takes over on the next load and clears older caches.
 * - Shows pushes, opens Commons at the item and reports the open so the
 *   notification is marked read; keeps the app badge.
 */
const VERSION = "commons-shell-v1";
const OFFLINE_URL = "/offline";
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png", "/icons/icon-512.png", "/icons/badge-96.png"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(PRECACHE);
    // The offline page's own styles, so it renders styled with no network.
    try {
      const html = await (await cache.match(OFFLINE_URL)).text();
      const assets = [...html.matchAll(/(?:href|src)="(\/_next\/static\/[^"]+)"/g)].map((match) => match[1]);
      await cache.addAll([...new Set(assets)]);
    } catch {
      // The page still works unstyled.
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name !== VERSION).map((name) => caches.delete(name)));
  })());
});

const isStatic = (url) => url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/");

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    // Network only; the offline page when the network is unreachable.
    event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE_URL)) || Response.error()));
    return;
  }
  if (isStatic(url)) {
    // Hashed and immutable: cache first.
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && response.type === "basic") {
        const cache = await caches.open(VERSION);
        await cache.put(request, response.clone());
      }
      return response;
    })());
  }
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "Commons", body: event.data ? event.data.text() : "" };
  }
  const title = payload.title || "Commons";
  event.waitUntil((async () => {
    if (typeof payload.badge === "number" && self.navigator.setAppBadge) {
      try {
        if (payload.badge > 0) await self.navigator.setAppBadge(payload.badge);
        else await self.navigator.clearAppBadge();
      } catch {
        // Badges are a convenience.
      }
    }
    await self.registration.showNotification(title, {
      body: payload.body || "",
      tag: payload.tag || undefined,
      renotify: Boolean(payload.tag),
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data: { url: payload.url || "/workspace", notificationId: payload.notificationId || "" },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = new URL(data.url || "/workspace", self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(Promise.all([data.notificationId ? report(data.notificationId) : null, openAt(target)]));
});

// The notification is marked read when opened from push (FR-60).
function report(notificationId) {
  return fetch("/api/push/opened", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ notificationId }),
  }).catch(() => undefined);
}

// Focuses an open Commons window at the item, or opens one.
async function openAt(target) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
  if (open) {
    try {
      await open.focus();
      if ("navigate" in open) {
        await open.navigate(target.href);
        return;
      }
    } catch {
      // Not controlled by this worker yet: open a window instead.
    }
  }
  await self.clients.openWindow(target.href);
}
