// Skummaren service worker: tar emot notiser. Inget offlinestöd.
const VERSION = 2;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
// En fetch-hanterare som bara släpper igenom allt (gör appen installerbar i fler webbläsare).
self.addEventListener("fetch", () => {});

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() }; }
  event.waitUntil(
    self.registration.showNotification(data.title || "Skummaren", {
      body: data.body || "Något nytt har dykt upp",
      icon: "icons/icon-192.png",
      badge: "icons/badge-96.png",
      tag: "skummaren",
      renotify: true,
      data: { url: data.url || "./#nytt" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "./#nytt", self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) {
        await w.focus();
        return w.navigate(url);
      }
    }
    return self.clients.openWindow(url);
  })());
});
