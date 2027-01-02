import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import type { ApiClient } from "../lib/api";
import { createLine, createPageOpener, createWayOut, loadOffline } from "../lib/open-pages";
import { createArrivals, savesData, watchReads } from "../lib/page-reads";

const turn = () => new Promise((resolve) => setImmediate(resolve));
const liveLine = () => {
  const line = createLine(async () => true);
  line.heard();
  return line;
};
const arrivalsWith = ({ onSettled = () => {}, ...options }: Partial<Parameters<typeof createWayOut>[0]> & { onSettled?(): void }, follow = true) => {
  const arrivals = createArrivals(onSettled);
  const wayOut = createWayOut({ line: liveLine(), writing: arrivals.writing, mayLeave: () => true, leave() {}, ...options });
  if (follow) arrivals.follow(wayOut);
  return { show: arrivals.show, use: wayOut.use, asked: () => arrivals.asked(false), answered: (reached: boolean | null) => arrivals.answered(reached, false), writeAsked: () => arrivals.asked(true), writeAnswered: () => arrivals.answered(true, true) };
};

test("a read reports whether Nowment answered, and a write says that it is one", async () => {
  const seen: (boolean | null)[] = [];
  const asked: boolean[] = [];
  const answers: (() => unknown)[] = [];
  const api = watchReads((async () => answers.shift()!()) as ApiClient, { asked: (write) => { asked.push(write); }, answered: (reached, write) => { if (!write) seen.push(reached); } });
  const fails = (cause: unknown) => () => { throw cause; };
  answers.push(() => "body");
  assert.equal(await api("/api/dashboard"), "body");
  assert.deepEqual(seen.splice(0), [true]);
  for (const [cause, reached] of [
    [new TypeError("Failed to fetch"), false],
    [Object.assign(new Error("late"), { code: "timeout", status: 0 }), false],
    [Object.assign(new Error("gateway"), { status: 502 }), false],
    [Object.assign(new Error("no such day"), { status: 404 }), true]
  ] as const) {
    answers.push(fails(cause));
    await assert.rejects(api("/api/dashboard"), cause);
    assert.deepEqual(seen.splice(0), [reached], cause.message);
  }
  answers.push(fails(new TypeError("Failed to fetch")));
  await assert.rejects(api("/api/settings", { method: "PUT" }));
  assert.deepEqual(asked, [false, false, false, false, false, true]);
  const dropped = new AbortController();
  dropped.abort();
  answers.push(fails(new DOMException("dropped", "AbortError")));
  await assert.rejects(api("/api/dashboard", { signal: dropped.signal }));
  assert.deepEqual([asked.length, seen], [7, [null]]);
});

test("the pages are fetched ahead a second after the last open read, so the first load goes first", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let settled = 0;
  const arrivals = arrivalsWith({ onSettled: () => { settled++; } }, false);
  arrivals.show("/dashboard");
  arrivals.asked();
  arrivals.asked();
  arrivals.answered(true);
  t.mock.timers.tick(5000);
  assert.equal(settled, 0, "a read is still open");
  arrivals.answered(true);
  t.mock.timers.tick(900);
  arrivals.asked();
  t.mock.timers.tick(900);
  arrivals.answered(null);
  t.mock.timers.tick(900);
  assert.equal(settled, 0);
  t.mock.timers.tick(100);
  assert.equal(settled, 1);
  arrivals.asked();
  arrivals.answered(false);
  t.mock.timers.tick(5000);
  assert.equal(settled, 1);
});

test("nothing is fetched ahead while /journal is still on its way to today's page", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let settled = 0;
  const arrivals = arrivalsWith({ onSettled: () => { settled++; } }, false);
  const read = () => { arrivals.asked(); arrivals.answered(true); t.mock.timers.tick(5000); };
  arrivals.show("/journal");
  read();
  assert.equal(settled, 0);
  arrivals.show("/journal/2026-09-02");
  read();
  assert.equal(settled, 1);
});

test("only the first read after moving to a page that reads the journal can call Nowment unreachable", () => {
  let unreachable = 0;
  const arrivals = arrivalsWith({ leave: () => { unreachable++; } });
  arrivals.show("/dashboard");
  arrivals.answered(false);
  assert.equal(unreachable, 0, "a page that loaded fully never loads itself again");
  arrivals.show("/journal/2026-09-02");
  arrivals.answered(false);
  arrivals.answered(false);
  assert.equal(unreachable, 1);
  arrivals.show("/thoughts");
  arrivals.answered(true);
  arrivals.answered(false);
  assert.equal(unreachable, 1);
  arrivals.show("/thoughts/12");
  arrivals.answered(false);
  arrivals.show("/settings");
  arrivals.answered(false);
  assert.equal(unreachable, 1, "a page that may hold a form is left alone");
});

test("a page that stays silent asks whether Nowment answers at all, and is given up only when it does not", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let unreachable = 0;
  const asked: string[] = [];
  const replies: ((reached: boolean) => void)[] = [];
  const arrivals = arrivalsWith({ leave: () => { unreachable++; }, answers: (path) => { asked.push(path); return new Promise((resolve) => replies.push(resolve)); } });
  const answer = async (reached: boolean) => { replies.shift()!(reached); await turn(); };
  arrivals.show("/dashboard");
  t.mock.timers.tick(10_000);
  assert.deepEqual(asked, []);
  arrivals.show("/thoughts");
  t.mock.timers.tick(4000);
  await answer(true);
  assert.deepEqual([asked, unreachable], [["/thoughts"], 0], "a slow read on a working connection goes on");
  arrivals.show("/memories");
  t.mock.timers.tick(4000);
  await answer(false);
  assert.equal(unreachable, 1);
  arrivals.show("/thoughts");
  t.mock.timers.tick(4000);
  arrivals.answered(true);
  await answer(false);
  assert.equal(unreachable, 1, "the page's own answer counts");
  arrivals.show("/memories");
  t.mock.timers.tick(4000);
  arrivals.show("/dashboard");
  await answer(false);
  assert.equal(unreachable, 1, "the person already went elsewhere");
});

test("with unsent writing a tap waits for an answer before the editor goes, as it does without pages fetched ahead", async () => {
  const went: string[] = [];
  const asked: string[] = [];
  const replies: ((status: number | null) => void)[] = [];
  let unsent = true;
  let here = "/journal/2026-09-02";
  const pages = createPageOpener({
    line: liveLine(),
    hasUnsent: () => unsent,
    push: (href) => went.push(`push ${href}`),
    load: (href) => went.push(`load ${href}`),
    here: () => here,
    request: ((href: string, init: RequestInit) => new Promise((resolve, reject) => {
      asked.push(`${init.method} ${href}`);
      replies.push((status) => status === null ? reject(new TypeError("Failed to fetch")) : resolve({ status }));
    })) as unknown as typeof fetch
  });
  const answer = async (status: number | null) => { replies.shift()!(status); await turn(); return went.splice(0); };

  assert.equal(pages.tap("/thoughts", true), true);
  await turn();
  assert.deepEqual([asked, went], [["HEAD /thoughts"], []]);
  assert.deepEqual(await answer(200), ["push /thoughts"]);
  pages.tap("/thoughts", true);
  assert.deepEqual(await answer(null), ["load /thoughts"]);
  pages.tap("/thoughts", true);
  assert.deepEqual(await answer(503), ["load /thoughts"]);

  pages.tap("/thoughts", true);
  pages.tap("/memories", true);
  assert.deepEqual(await answer(200), [], "the newer tap wins");
  assert.deepEqual(await answer(200), ["push /memories"]);

  pages.tap("/thoughts", true);
  here = "/dashboard";
  assert.deepEqual(await answer(200), [], "the person already went elsewhere");

  unsent = false;
  assert.equal(pages.tap("/thoughts", true), false);
  pages.open("/journal/2026-09-01");
  assert.deepEqual(went, ["push /journal/2026-09-01"]);
  assert.equal(replies.length, 0);
});

test("nothing is fetched ahead with data saver on or on a 2G connection", () => {
  assert.equal(savesData({ saveData: true, effectiveType: "4g" }), true);
  for (const effectiveType of ["slow-2g", "2g"]) assert.equal(savesData({ effectiveType }), true);
  for (const connection of [undefined, {}, { saveData: false, effectiveType: "3g" }]) assert.equal(savesData(connection), false);
});

test("a link whose day has passed opens today, also in a tab left open all night", () => {
  const went: string[] = [];
  const pages = createPageOpener({ line: liveLine(), hasUnsent: () => false, push: (href) => went.push(href), load() {}, here: () => "/dashboard" });
  assert.equal(pages.tap("/journal/2026-09-02", true, "/journal/2026-09-02"), false);
  assert.equal(pages.tap("/journal/2026-09-02", true, "/journal/2026-09-03"), true);
  assert.deepEqual(went, ["/journal/2026-09-03"]);
});

test("a page is given up only while nothing would be lost by loading it again", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let left = 0;
  let free = true;
  const arrivals = arrivalsWith({ mayLeave: () => free, leave: () => { left++; } });
  arrivals.show("/dashboard");

  arrivals.writeAsked();
  arrivals.show("/memories");
  arrivals.answered(false);
  t.mock.timers.tick(5000);
  assert.equal(left, 0, "a photo is still being sent");
  arrivals.writeAnswered();
  t.mock.timers.tick(1000);
  assert.equal(left, 1);

  free = false;
  arrivals.show("/thoughts");
  arrivals.answered(false);
  t.mock.timers.tick(5000);
  assert.equal(left, 1, "a photo that failed is only in this tab");
  arrivals.answered(true);
  free = true;
  t.mock.timers.tick(5000);
  assert.equal(left, 1, "the connection came back");

  arrivals.show("/journal/2026-09-02");
  arrivals.use();
  arrivals.answered(false);
  t.mock.timers.tick(5000);
  assert.equal(left, 1, "a recording may be running");
});

test("a tap opens a page fetched ahead at once only while the connection answered a moment ago", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const went: string[] = [];
  const asked: string[] = [];
  let reply: (() => void) | undefined;
  const line = createLine(async () => true);
  const pages = createPageOpener({
    line, hasUnsent: () => false, push: (href) => went.push(href), load() {}, here: () => "/journal/2026-09-02",
    request: ((href: string) => { asked.push(href); return new Promise((resolve) => { reply = () => resolve({ status: 200 }); }); }) as unknown as typeof fetch
  });
  assert.equal(pages.tap("/memories", false), false, "a page that was not fetched ahead asks the server itself");
  line.heard();
  t.mock.timers.tick(19_000);
  assert.equal(pages.tap("/memories", true), false);
  t.mock.timers.tick(2000);
  assert.equal(pages.tap("/memories", true), true, "the editor stays until the server answers");
  await turn();
  assert.deepEqual([asked, went], [["/memories"], []]);
  reply!();
  await turn();
  assert.deepEqual(went, ["/memories"]);
  assert.equal(pages.tap("/thoughts", true), false, "that answer counts for the next tap");
});

test("using the page checks a connection that went quiet, one small request at a time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let asked = 0;
  let reply: ((answered: boolean) => void) | undefined;
  const line = createLine(() => { asked++; return new Promise((resolve) => { reply = resolve; }); });
  line.heard();
  t.mock.timers.tick(9000);
  void line.check();
  assert.equal(asked, 0);
  t.mock.timers.tick(12_000);
  void line.check();
  void line.check();
  assert.deepEqual([asked, line.alive()], [1, false]);
  reply!(false);
  await turn();
  assert.equal(line.alive(), false);
  void line.check();
  reply!(true);
  await turn();
  assert.deepEqual([asked, line.alive()], [2, true]);
});

test("after a page file failed to load, every move is a full page load", () => {
  const went: string[] = [];
  const pages = createPageOpener({ line: liveLine(), hasUnsent: () => false, push: (href) => went.push(`push ${href}`), load: (href) => went.push(`load ${href}`), here: () => "/dashboard" });
  pages.breakOff();
  pages.open("/journal/2026-09-02");
  assert.deepEqual([went, pages.isBroken()], [["load /journal/2026-09-02"], true]);
});

test("the service worker is told first, and a worker that does not know the message only costs half a second", async () => {
  const load = (worker: Pick<ServiceWorker, "postMessage">) => new Promise<number>((resolve) => { const from = Date.now(); loadOffline(worker, () => resolve(Date.now() - from)); });
  assert.ok(await load({ postMessage: ((data: unknown, [port]: MessagePort[]) => { assert.equal(data, "unreachable"); port.postMessage("ready"); port.close(); }) as ServiceWorker["postMessage"] }) < 400);
  assert.ok(await load({ postMessage() {} }) >= 490);
});

test("a page that got no answer is loaded from the offline copy once, without asking the server again", async () => {
  const offline = new Response("offline");
  const listeners: { type: string; handler(event: unknown): void }[] = [];
  const self = { addEventListener: (type: string, handler: (event: unknown) => void) => { listeners.push({ type, handler }); }, location: { origin: "http://localhost" } };
  let asked = 0;
  vm.runInNewContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), { self, caches: { match: async () => offline }, fetch: async () => { asked++; return new Response("live"); }, URL, Response, setTimeout });
  const send = (type: string, event: object) => {
    let stopped = false;
    for (const { handler } of listeners.filter((one) => one.type === type)) if (!stopped) handler({ ...event, stopImmediatePropagation: () => { stopped = true; }, waitUntil() {} });
  };
  const replies: unknown[] = [];
  const say = (data: string) => send("message", { data, ports: [{ postMessage: (reply: unknown) => { replies.push(reply); } }] });
  const open = async (url: string, mode: string) => {
    let answer: unknown = null;
    send("fetch", { request: { url: `http://localhost${url}`, method: "GET", mode }, respondWith: (response: unknown) => { answer = response; } });
    return answer && await (await answer as Response).clone().text();
  };
  say("other");
  assert.equal(await open("/journal/2026-09-02", "navigate"), "live");
  say("unreachable");
  assert.deepEqual(replies, ["ready"]);
  assert.equal(await open("/api/auth/me", "cors"), null);
  assert.equal(await open("/journal/2026-09-02", "navigate"), "offline");
  assert.equal(asked, 1);
  assert.equal(await open("/journal/2026-09-02", "navigate"), "live");
});
