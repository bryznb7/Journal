// precache-hash: 0761ed649e9034c8da2ad8894dae79808a188bdfc356f9bc3615cfaa86056ca0
const CACHE = "nowment-static-v15";
const PRECACHE = ["/offline.html", "/icon-192.png", "/offline-theme.js", "/offline.js", "/fonts/Figtree-Variable.woff2", "/fonts/Literata-Variable.woff2"];
const CACHE_FIRST = ["/offline-theme.js", "/offline.js", "/fonts/Figtree-Variable.woff2", "/fonts/Literata-Variable.woff2"];
const APP_PAGE = /^\/(dashboard|journal|life|memories|print|settings|thoughts|week|wishlist|year)(\/|$)/;
const WAIT_MS = 4000;
const LATE_MS = 30000;
let late = null;
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => ["nowment-", "daybook-"].some((prefix) => key.startsWith(prefix)) && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});
const offlinePage = () => caches.match("/offline.html").catch(() => undefined);
const offline = () => offlinePage().then((page) => page ?? Response.error());
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ask = (request, init) => fetch(request, init).then((response) => [502, 503, 504].includes(response.status) ? null : response, () => null);
async function wholePage(answer) {
  const response = await answer;
  await response?.clone().arrayBuffer();
  return response;
}
async function handOver(event, answer) {
  const response = await Promise.race([wholePage(answer).catch(() => null), pause(LATE_MS)]);
  if (!response) return;
  const held = late = { url: event.request.url, response };
  const page = await self.clients.get(event.resultingClientId);
  page?.postMessage("answered");
  await pause(WAIT_MS);
  if (late === held) late = null;
}
async function openAppPage(event) {
  const answer = ask(event.request, { cache: "no-store" });
  const first = await Promise.race([answer, pause(WAIT_MS).then(() => "stalled")]);
  if (first !== "stalled") return first ?? offline();
  const page = await offlinePage();
  if (!page) return await answer ?? Response.error();
  event.waitUntil(handOver(event, answer));
  return page;
}
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    const ready = late?.url === request.url ? late.response : null;
    late = null;
    event.respondWith(ready ?? (event.resultingClientId && APP_PAGE.test(url.pathname) ? openAppPage(event) : ask(request).then((response) => response ?? offline())));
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
