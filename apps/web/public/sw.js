// precache-hash: 8801bce7d850e741e509b226e417d45c6ed5afe9621a98f8e3d09d5ecfb23ee8
const CACHE = "nowment-static-v15";
const PRECACHE = ["/offline.html", "/icon-192.png", "/offline-theme.js", "/offline.js", "/fonts/Figtree-Variable.woff2", "/fonts/Literata-Variable.woff2"];
const CACHE_FIRST = ["/offline-theme.js", "/offline.js", "/fonts/Figtree-Variable.woff2", "/fonts/Literata-Variable.woff2"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
let unreachable = 0;
self.addEventListener("message", (event) => {
  if (event.data !== "unreachable") return;
  unreachable = Date.now();
  event.ports[0]?.postMessage("ready");
});
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate" || Date.now() - unreachable > 2000) return;
  unreachable = 0;
  event.stopImmediatePropagation();
  event.respondWith(offline());
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => ["nowment-", "daybook-"].some((prefix) => key.startsWith(prefix)) && key !== CACHE).map((key) => caches.delete(key))))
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
  if (CACHE_FIRST.includes(url.pathname)) {
    event.respondWith(caches.match(url.pathname).then((hit) => hit ?? fetch(request)));
    return;
  }
  if (url.pathname === "/icon-192.png" && request.destination === "image") {
    event.respondWith(caches.match("/icon-192.png").then((hit) => hit ?? fetch(request)));
  }
});
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("Nowment", { body: "A moment to write today's entry.", icon: "/icon-192.png", tag: "daily-reminder" }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((windows) => {
    const open = windows.find((client) => new URL(client.url).pathname.startsWith("/journal/"));
    return open ? open.focus() : self.clients.openWindow("/journal");
  }));
});
