import assert from "node:assert/strict";
import test from "node:test";
import type { ApiClient } from "../lib/api";
import { createArrivals, createPageOpener, savesData, watchReads } from "../lib/open-pages";

const turn = () => new Promise((resolve) => setImmediate(resolve));

test("a read reports whether Nowment answered, and a write reports nothing", async () => {
  const seen: (boolean | null)[] = [];
  let asked = 0;
  const answers: (() => unknown)[] = [];
  const api = watchReads((async () => answers.shift()!()) as ApiClient, { asked: () => { asked++; }, answered: (reached) => seen.push(reached) });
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
  assert.equal(asked, 5);
  const dropped = new AbortController();
  dropped.abort();
  answers.push(fails(new DOMException("dropped", "AbortError")));
  await assert.rejects(api("/api/dashboard", { signal: dropped.signal }));
  assert.deepEqual([asked, seen], [6, [null]]);
});

test("the pages are fetched ahead a second after the last open read, so the first load goes first", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let settled = 0;
  const arrivals = createArrivals({ onSettled: () => { settled++; }, onUnreachable() {} });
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
  const arrivals = createArrivals({ onSettled: () => { settled++; }, onUnreachable() {} });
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
  const arrivals = createArrivals({ onSettled() {}, onUnreachable: () => { unreachable++; } });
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
  const arrivals = createArrivals({ onSettled() {}, onUnreachable: () => { unreachable++; }, answers: (path) => { asked.push(path); return new Promise((resolve) => replies.push(resolve)); } });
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

  assert.equal(pages.tap("/thoughts"), true);
  await turn();
  assert.deepEqual([asked, went], [["HEAD /thoughts"], []]);
  assert.deepEqual(await answer(200), ["push /thoughts"]);
  pages.tap("/thoughts");
  assert.deepEqual(await answer(null), ["load /thoughts"]);
  pages.tap("/thoughts");
  assert.deepEqual(await answer(503), ["load /thoughts"]);

  pages.tap("/thoughts");
  pages.tap("/memories");
  assert.deepEqual(await answer(200), [], "the newer tap wins");
  assert.deepEqual(await answer(200), ["push /memories"]);

  pages.tap("/thoughts");
  here = "/dashboard";
  assert.deepEqual(await answer(200), [], "the person already went elsewhere");

  unsent = false;
  assert.equal(pages.tap("/thoughts"), false);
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
  const pages = createPageOpener({ hasUnsent: () => false, push: (href) => went.push(href), load() {}, here: () => "/dashboard" });
  assert.equal(pages.tap("/journal/2026-09-02", "/journal/2026-09-02"), false);
  assert.equal(pages.tap("/journal/2026-09-02", "/journal/2026-09-03"), true);
  assert.deepEqual(went, ["/journal/2026-09-03"]);
});
