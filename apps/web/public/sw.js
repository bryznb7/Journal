// precache-hash: 19c2a5518c3efcfb7250c60538f0bfd3ebbab66e7121381cecfff0c8fa719080
const CACHE = "daybook-static-v6"; // bump with precache-hash, and on any sw.js change
const PRECACHE = ["/offline.html", "/icon-192.png", "/offline-theme.js", "/offline.js"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith("daybook-") && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});
const offline = () => caches.match("/offline.html").then((page) => page ?? Response.error());
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then((response) => [502, 503, 504].includes(response.status) ? offline() : response, offline));
    return;
  }
  if (url.pathname === "/offline-theme.js" || url.pathname === "/offline.js") {
    event.respondWith(caches.match(url.pathname).then((hit) => hit ?? fetch(request)));
    return;
  }
  if (url.pathname === "/icon-192.png" && request.destination === "image") {
    event.respondWith(caches.match("/icon-192.png").then((hit) => hit ?? fetch(request)));
  }
});
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("Dearo", { body: "A moment to write today's entry.", icon: "/icon-192.png", tag: "daily-reminder" }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((windows) => {
    const open = windows.find((client) => new URL(client.url).pathname.startsWith("/journal/"));
    return open ? open.focus() : self.clients.openWindow("/journal");
  }));
});
