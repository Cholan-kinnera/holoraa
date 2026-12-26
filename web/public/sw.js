// Push notifications and an offline page. Nothing with user data is ever cached.
const CACHE = "holoraa-offline-v1";
const ICON = "/icons/icon-192.png";
const OFFLINE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([OFFLINE, ICON]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE)));
  } else if (request.url === self.location.origin + ICON) {
    event.respondWith(caches.match(ICON).then((cached) => cached || fetch(request)));
  }
});

const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

// Safari drops a subscription whose pushes show nothing; Chrome and Firefox allow it.
const WEBKIT_ONLY = /AppleWebKit/.test(self.navigator.userAgent) && !/Chrome|Chromium/.test(self.navigator.userAgent);

// The push carries nothing, so the notification says only that something arrived.
self.addEventListener("push", (event) => {
  event.waitUntil(
    windows().then(async (list) => {
      const inFront = list.some((client) => client.visibilityState === "visible" && client.focused);
      if (inFront && !WEBKIT_ONLY) return;
      await self.registration.showNotification("Holoraa", {
        body: "You have a new message",
        icon: ICON,
        tag: "holoraa-message",
        renotify: !inFront,
      });
      if (inFront) (await self.registration.getNotifications({ tag: "holoraa-message" })).forEach((n) => n.close());
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    windows().then((list) => {
      const open = list.find((client) => new URL(client.url).pathname.startsWith("/app"));
      return open ? open.focus() : self.clients.openWindow("/app");
    }),
  );
});
