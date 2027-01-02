import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { moveOldStorageScript } from "../lib/old-names";

const read = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url));
const ORIGIN = "http://127.0.0.1:4318";
const PRECACHE = ["/offline.html", "/icon-192.png", "/offline-theme.js", "/offline.js", "/fonts/Figtree-Variable.woff2", "/fonts/Literata-Variable.woff2"];

type Init = { url: string; method?: string; mode?: string; destination?: string; headers?: Record<string, string> };

function loadWorker({ fetch, cached = {}, keys = [], windows = [], broken = false }: { broken?: boolean; fetch?: (request: unknown) => Promise<Response>; cached?: Record<string, Response>; keys?: string[]; windows?: unknown[] } = {}) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const log = { put: [] as unknown[], addAll: [] as unknown[], deleted: [] as string[], match: [] as string[], fetch: [] as unknown[], cache: [] as unknown[], order: [] as string[], shown: [] as unknown[][], opened: [] as string[] };
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  const pages: Record<string, unknown[]> = {};
  const shownMarker = Promise.resolve("shown");
  const openedMarker = Promise.resolve("opened");
  const caches = {
    open: async () => ({
      addAll: async (paths: string[]) => { log.addAll.push(paths); log.order.push("addAll"); },
      match: async (path: string) => cached[path],
      put: async (...args: unknown[]) => { log.put.push(args); },
    }),
    match: async (path: string) => { log.match.push(path); if (broken) throw new Error("storage"); return cached[path]; },
    keys: async () => keys,
    delete: async (key: string) => { log.deleted.push(key); return true; },
  };
  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) => { handlers[type] = handler; },
    skipWaiting: async () => { log.order.push("skipWaiting"); },
    clients: { claim: async () => { log.order.push("claim"); }, matchAll: async () => windows, get: async (id: string) => pages[id] && { postMessage: (message: unknown) => { pages[id].push(message); } }, openWindow: (url: string) => { log.opened.push(url); return openedMarker; } },
    location: { origin: ORIGIN },
    registration: { unregister: async () => true, showNotification: (...args: unknown[]) => { log.shown.push(args); return shownMarker; } },
  };
  const stub = async (request: unknown, init?: RequestInit) => {
    log.fetch.push(request);
    log.cache.push(init?.cache);
    if (!fetch) throw new TypeError("Failed to fetch");
    return fetch(request);
  };
  vm.runInNewContext(read("sw.js").toString(), { self, caches, fetch: stub, URL, Response, Promise, setTimeout: (run: () => void, ms: number) => { timers.push({ at: now + ms, run }); } });

  async function dispatch(type: string, init?: Init) {
    let responded: Promise<unknown> | undefined;
    const waited: Promise<unknown>[] = [];
    const event = {
      request: init && { url: new URL(init.url, ORIGIN).href, method: init.method ?? "GET", mode: init.mode ?? "no-cors", destination: init.destination ?? "", headers: new Headers(init.headers) },
      respondWith: (p: Promise<unknown>) => { responded = p; },
      waitUntil: (p: Promise<unknown>) => { waited.push(p); },
    };
    handlers[type](event);
    await Promise.all(waited);
    return { responded: responded && (await responded), hadRespond: responded !== undefined };
  }
  function open(path: string, page = "page") {
    const waited: Promise<unknown>[] = [];
    let answer: Response | undefined;
    let hadRespond = false;
    pages[page] = [];
    handlers.fetch({
      request: { url: new URL(path, ORIGIN).href, method: "GET", mode: "navigate", destination: "document", headers: new Headers() },
      resultingClientId: page,
      respondWith: (p: Promise<Response>) => { hadRespond = true; void Promise.resolve(p).then((response) => { answer = response; }); },
      waitUntil: (p: Promise<unknown>) => { waited.push(p); },
    });
    return { answer: () => answer, hadRespond, waited, messages: pages[page] };
  }
  async function pass(ms: number) {
    await settled();
    now += ms;
    const due = timers.filter((timer) => timer.at <= now);
    timers = timers.filter((timer) => timer.at > now);
    for (const timer of due) timer.run();
    await settled();
  }
  async function notify(type: "push" | "notificationclick", extra: object = {}) {
    const waited: unknown[] = [];
    let closed = 0;
    handlers[type]({ ...extra, notification: { close: () => { closed++; } }, waitUntil: (p: unknown) => { waited.push(p); } });
    await Promise.all(waited);
    return { waited, closed };
  }
  return { dispatch, notify, open, pass, log, shownMarker, openedMarker };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

function slowServer() {
  const waiting: { resolve: (response: Response) => void; reject: (cause: Error) => void }[] = [];
  return { waiting, fetch: () => new Promise<Response>((resolve, reject) => { waiting.push({ resolve, reject }); }) };
}

function windowClient(url: string) {
  const calls = { focus: 0, navigate: 0 };
  const focused = Promise.resolve("focused");
  return { url: new URL(url, ORIGIN).href, focus: () => { calls.focus++; return focused; }, navigate: async () => { calls.navigate++; }, calls, focused };
}

test("AC-1: ignored requests never reach respondWith or cache.put", async () => {
  const worker = loadWorker({ fetch: async () => new Response("x") });
  const ignored: Init[] = [
    { url: "/api/journal/2026-11-05", method: "POST" },
    { url: "/x", method: "PUT" },
    { url: "https://other.example/a.js" },
    { url: "/api/auth/me" },
    { url: "/journal/2026-11-05?_rsc=abc", headers: { RSC: "1" } },
    { url: "/manifest.webmanifest" },
    { url: "/_next/static/chunks/a.js", destination: "script" },
  ];
  for (const init of ignored) assert.equal((await worker.dispatch("fetch", init)).hadRespond, false, init.url);
  assert.equal(worker.log.put.length, 0);
});

test("AC-2: failed or 502-504 navigations get the offline page, others pass through", async () => {
  const page = new Response("offline");
  for (const outcome of ["reject", 502, 503, 504]) {
    const worker = loadWorker({
      cached: { "/offline.html": page },
      fetch: async () => {
        if (outcome === "reject") throw new TypeError("Failed to fetch");
        return new Response("", { status: outcome as number });
      },
    });
    const result = await worker.dispatch("fetch", { url: "/dashboard", mode: "navigate" });
    assert.equal(result.responded, page, String(outcome));
  }
  for (const status of [200, 500]) {
    const response = new Response("", { status });
    const worker = loadWorker({ cached: { "/offline.html": page }, fetch: async () => response });
    const result = await worker.dispatch("fetch", { url: "/dashboard", mode: "navigate" });
    assert.equal(result.responded, response, String(status));
    assert.equal(worker.log.put.length, 0);
  }
});

test("AC-3: the icon is served cache-first and never written", async () => {
  const icon = new Response("png");
  const hit = loadWorker({ cached: { "/icon-192.png": icon }, fetch: async () => new Response("net") });
  assert.equal((await hit.dispatch("fetch", { url: "/icon-192.png", destination: "image" })).responded, icon);
  assert.equal(hit.log.fetch.length, 0);

  const net = new Response("net");
  const miss = loadWorker({ fetch: async () => net });
  assert.equal((await miss.dispatch("fetch", { url: "/icon-192.png", destination: "image" })).responded, net);
  assert.equal(miss.log.fetch.length, 1);
  assert.equal(miss.log.put.length, 0);

  const nav = loadWorker({ fetch: async () => new Response("x") });
  await nav.dispatch("fetch", { url: "/_next/static/x.js", mode: "navigate" });
  await nav.dispatch("fetch", { url: "/icon-192.png", mode: "navigate" });
  assert.equal(nav.log.put.length, 0);
});

test("AC-4: install precaches then activates; activate drops outdated caches under the old and the new name", async () => {
  const worker = loadWorker({ keys: ["daybook-static-v1", "daybook-static-v13", "nowment-static-v13", "nowment-static-v14", "nowment-static-v15", "other-cache"] });
  await worker.dispatch("install");
  assert.equal(JSON.stringify(worker.log.addAll), JSON.stringify([PRECACHE]));
  assert.deepEqual(worker.log.order, ["addAll", "skipWaiting"]);
  await worker.dispatch("activate");
  assert.deepEqual(worker.log.deleted, ["daybook-static-v1", "daybook-static-v13", "nowment-static-v13", "nowment-static-v14"]);
  assert.equal(worker.log.order.at(-1), "claim");
  for (const path of PRECACHE.map((entry) => entry.slice(1))) assert.ok(existsSync(new URL(`../public/${path}`, import.meta.url)), path);
});

test("AC-4: cache name is nowment-static-v15 and PRECACHE is exact", () => {
  const source = read("sw.js").toString();
  assert.match(source, /const CACHE = "nowment-static-v15"/);
  assert.deepEqual(JSON.parse(/const PRECACHE = (\[.*?\]);/.exec(source)?.[1] ?? "null"), PRECACHE);
});

test("AC-11 offline page has no inline script", () => {
  const html = read("offline.html").toString();
  assert.equal(/<script>[\s\S]*?\S[\s\S]*?<\/script>/.test(html), false);
  const theme = html.indexOf('<script src="/offline-theme.js"></script>');
  assert.ok(theme > -1 && theme < html.indexOf("</head>"));
  const script = html.indexOf('<script src="/offline.js"></script>');
  assert.ok(script > html.indexOf("Try again"));
  for (const text of ["Can't reach Nowment", 'role="alert"', "Try again"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes("/api/"));
  assert.ok(read("offline-theme.js").toString().startsWith(`${moveOldStorageScript}\n`), "offline-theme.js begins with moveOldStorageScript from lib/old-names.ts");
  assert.ok(read("offline-theme.js").toString().includes("nowment:theme"));
  const js = read("offline.js").toString();
  assert.ok(js.includes('addEventListener("online"') && js.includes("const reload"));
});

test("AC-42: precache-hash covers every PRECACHE file", () => {
  const hash = createHash("sha256");
  for (const path of PRECACHE) hash.update(read(path.slice(1)));
  assert.equal(/^\/\/ precache-hash: (\w+)/.exec(read("sw.js").toString())?.[1], hash.digest("hex"));
});

test("AC-11 precached text files are LF everywhere", () => {
  const attributes = readFileSync(new URL("../../../.gitattributes", import.meta.url), "utf8").split(/\r?\n/);
  for (const name of ["offline.html", "offline.js", "offline-theme.js"]) assert.ok(attributes.includes(`apps/web/public/${name} text eol=lf`), name);
});

test("AC-11 offline scripts are answered from the cache", async () => {
  const js = new Response("js");
  const theme = new Response("theme");
  const worker = loadWorker({ cached: { "/offline.js": js, "/offline-theme.js": theme } });
  assert.equal((await worker.dispatch("fetch", { url: "/offline.js", destination: "script" })).responded, js);
  assert.equal((await worker.dispatch("fetch", { url: "/offline-theme.js", destination: "script" })).responded, theme);
  assert.equal(worker.log.fetch.length, 0);
});

test("the offline page's fonts are answered from the cache", async () => {
  const figtree = new Response("figtree");
  const literata = new Response("literata");
  const worker = loadWorker({ cached: { "/fonts/Figtree-Variable.woff2": figtree, "/fonts/Literata-Variable.woff2": literata } });
  assert.equal((await worker.dispatch("fetch", { url: "/fonts/Figtree-Variable.woff2", destination: "font" })).responded, figtree);
  assert.equal((await worker.dispatch("fetch", { url: "/fonts/Literata-Variable.woff2", destination: "font" })).responded, literata);
  assert.equal(worker.log.fetch.length, 0);
  assert.equal((await worker.dispatch("fetch", { url: "/fonts/OFL-Figtree.txt" })).hadRespond, false);
  const html = read("offline.html").toString();
  for (const path of ["/fonts/Figtree-Variable.woff2", "/fonts/Literata-Variable.woff2", "/icon-192.png"]) assert.ok(html.includes(`"${path}"`), path);
});

test("AC-19: push shows the fixed notification and ignores data", async () => {
  const worker = loadWorker({ fetch: async () => new Response("x") });
  const { waited } = await worker.notify("push", { data: { text: () => "secret entry" } });
  assert.deepEqual(waited, [worker.shownMarker]);
  assert.equal(JSON.stringify(worker.log.shown), JSON.stringify([["Nowment", { body: "A moment to write today's entry.", icon: "/icon-192.png", tag: "daily-reminder" }]]));
  assert.equal(worker.log.fetch.length, 0);
});

test("AC-19: click opens /journal with no window", async () => {
  const worker = loadWorker();
  const { waited, closed } = await worker.notify("notificationclick");
  assert.equal(closed, 1);
  assert.deepEqual(waited.length, 1);
  assert.equal(await waited[0], "opened");
  assert.deepEqual(worker.log.opened, ["/journal"]);
  assert.equal(worker.log.fetch.length, 0);
});

test("AC-19: click focuses an open journal window", async () => {
  const journal = windowClient("/journal/2026-11-05");
  const worker = loadWorker({ windows: [windowClient("/settings"), journal] });
  const { waited, closed } = await worker.notify("notificationclick");
  assert.equal(closed, 1);
  assert.equal(await waited[0], "focused");
  assert.deepEqual(journal.calls, { focus: 1, navigate: 0 });
  assert.deepEqual(worker.log.opened, []);
  assert.equal(worker.log.fetch.length, 0);
});

test("AC-19: click opens a new window over a settings window", async () => {
  const settings = windowClient("/settings");
  const worker = loadWorker({ windows: [settings] });
  const { waited, closed } = await worker.notify("notificationclick");
  assert.equal(closed, 1);
  assert.equal(await waited[0], "opened");
  assert.deepEqual(worker.log.opened, ["/journal"]);
  assert.deepEqual(settings.calls, { focus: 0, navigate: 0 });
  assert.equal(worker.log.fetch.length, 0);
});

test("an app page that gets no answer becomes the offline page after 4 seconds", async () => {
  const page = new Response("offline");
  const worker = loadWorker({ cached: { "/offline.html": page }, fetch: slowServer().fetch });
  const visit = worker.open("/dashboard");
  await worker.pass(3999);
  assert.equal(visit.answer(), undefined, "a slow answer still has time");
  await worker.pass(1);
  assert.equal(visit.answer(), page);
  assert.equal(worker.log.fetch.length, 1, "nothing is asked twice");
  assert.deepEqual(worker.log.cache, ["no-store"], "a later try does not queue behind this request in the browser's cache");
  assert.equal(worker.log.put.length, 0);
});

test("an app page that answers inside the limit is the real page", async () => {
  const server = slowServer();
  const worker = loadWorker({ cached: { "/offline.html": new Response("offline") }, fetch: server.fetch });
  const visit = worker.open("/journal");
  await worker.pass(3999);
  const real = new Response("app");
  server.waiting[0].resolve(real);
  await worker.pass(0);
  assert.equal(visit.answer(), real);
  await worker.pass(60_000);
  assert.deepEqual(visit.messages, []);
  assert.equal(visit.waited.length, 0);
});

test("an answer after the limit is announced to the offline page and opens the app without a second request", async () => {
  const server = slowServer();
  const worker = loadWorker({ cached: { "/offline.html": new Response("offline") }, fetch: server.fetch });
  const visit = worker.open("/dashboard", "offline page");
  await worker.pass(4000);
  assert.deepEqual(visit.messages, []);
  const real = new Response("app");
  server.waiting[0].resolve(real);
  await worker.pass(0);
  assert.deepEqual(visit.messages, ["answered"]);
  const reload = worker.open("/dashboard", "app");
  await worker.pass(0);
  assert.equal(reload.answer(), real);
  assert.equal(server.waiting.length, 1);
  worker.open("/dashboard", "another");
  await worker.pass(0);
  assert.equal(server.waiting.length, 2, "the late answer is used once");
  assert.equal(worker.log.put.length, 0, "the late answer is never stored");
});

test("a late answer is only for the page it was asked for, and is dropped when nobody takes it", async () => {
  for (const [wait, path] of [[0, "/journal/2026-11-05"], [4000, "/dashboard"]] as const) {
    const server = slowServer();
    const worker = loadWorker({ cached: { "/offline.html": new Response("offline") }, fetch: server.fetch });
    worker.open("/dashboard", "offline page");
    await worker.pass(4000);
    server.waiting[0].resolve(new Response("app"));
    await worker.pass(wait);
    const next = worker.open(path, "next");
    await worker.pass(0);
    assert.equal(next.answer(), undefined, path);
    assert.equal(server.waiting.length, 2, path);
  }
});

test("a failure after the limit says nothing", async () => {
  for (const fail of [(request: { reject: (cause: Error) => void }) => request.reject(new TypeError("Failed to fetch")), (request: { resolve: (response: Response) => void }) => request.resolve(new Response("", { status: 502 }))]) {
    const server = slowServer();
    const worker = loadWorker({ cached: { "/offline.html": new Response("offline") }, fetch: server.fetch });
    const visit = worker.open("/dashboard");
    await worker.pass(4000);
    fail(server.waiting[0]);
    await worker.pass(0);
    assert.deepEqual(visit.messages, []);
  }
});

test("an answer whose page never arrives in full is not announced", async () => {
  for (const end of ["fails", "stalls"]) {
    const server = slowServer();
    const worker = loadWorker({ cached: { "/offline.html": new Response("offline") }, fetch: server.fetch });
    const visit = worker.open("/dashboard");
    await worker.pass(4000);
    server.waiting[0].resolve(new Response(new ReadableStream({ start: (body) => { body.enqueue(new TextEncoder().encode("<html>")); if (end === "fails") body.error(new TypeError("network error")); } })));
    await worker.pass(0);
    assert.deepEqual(visit.messages, [], end);
    worker.open("/dashboard", "next");
    await worker.pass(0);
    assert.equal(server.waiting.length, 2, `${end}: the next try asks again`);
  }
});

test("a request that is never answered lets go of the worker, so an update is not held back", async () => {
  const worker = loadWorker({ cached: { "/offline.html": new Response("offline") }, fetch: slowServer().fetch });
  const visit = worker.open("/dashboard");
  await worker.pass(4000);
  let done = false;
  void Promise.all(visit.waited).then(() => { done = true; });
  await worker.pass(29_999);
  assert.equal(done, false);
  await worker.pass(1);
  assert.equal(done, true);
});

test("without a usable cache a slow app page still opens", async () => {
  for (const broken of [false, true]) {
    const server = slowServer();
    const worker = loadWorker({ broken, fetch: server.fetch });
    const visit = worker.open("/dashboard");
    await worker.pass(4000);
    const real = new Response("app");
    server.waiting[0].resolve(real);
    await worker.pass(0);
    assert.equal(visit.answer(), real);
  }
});

test("only the signed-in app's pages have a limit", async () => {
  const folders = readdirSync(new URL("../app/(authenticated)/", import.meta.url), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `/${entry.name}`);
  const inside = ["/journal/2026-11-05", "/thoughts/new", "/thoughts?type=2", "/dashboard?from=push"];
  const outside = ["/", "/sign-in", "/sign-up", "/verify-email#token=secret", "/reset-password#token=secret", "/forgot-password", "/privacy", "/terms", "/help", "/delete-account", "/journalism"];
  for (const path of [...folders, ...inside, ...outside]) {
    const page = new Response("offline");
    const server = slowServer();
    const worker = loadWorker({ cached: { "/offline.html": page }, fetch: server.fetch });
    const visit = worker.open(path);
    await worker.pass(600_000);
    assert.equal(visit.answer(), outside.includes(path) ? undefined : page, path);
    server.waiting[0].reject(new TypeError("Failed to fetch"));
    await worker.pass(0);
    assert.equal(visit.answer(), page, `${path} after the connection fails`);
  }
});

test("a browser that cannot name the page it opens keeps waiting, because it could not be told of a late answer", async () => {
  const server = slowServer();
  const worker = loadWorker({ cached: { "/offline.html": new Response("offline") }, fetch: server.fetch });
  const visit = worker.open("/dashboard", "");
  await worker.pass(4000);
  assert.equal(visit.answer(), undefined);
  const real = new Response("app");
  server.waiting[0].resolve(real);
  await worker.pass(0);
  assert.equal(visit.answer(), real);
});

test("a form sent to an app page is left to the browser", async () => {
  const worker = loadWorker({ fetch: async () => new Response("x") });
  assert.equal((await worker.dispatch("fetch", { url: "/dashboard", method: "POST", mode: "navigate" })).hadRespond, false);
});

test("a redirect is passed on as it came", async () => {
  const redirect = Response.redirect(`${ORIGIN}/journal/2026-11-05`);
  const worker = loadWorker({ cached: { "/offline.html": new Response("offline") }, fetch: async () => redirect });
  const visit = worker.open("/journal");
  await worker.pass(0);
  assert.equal(visit.answer(), redirect);
});
