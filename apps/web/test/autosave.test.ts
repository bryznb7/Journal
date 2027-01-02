import assert from "node:assert/strict";
import test from "node:test";
import { createAutosaver, saveFailureMessage, watchReconnect, writesLeftBehind, writeSettled } from "../lib/autosave";
import { adoptSessionDraft } from "../lib/drafts";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const mapStorage = (values = new Map<string, string>()) => ({
  values,
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); },
  removeItem: (key: string) => { values.delete(key); }
});

function setup(save: (value: string) => Promise<void>, extra: { verify?: () => Promise<void>; base?: () => string; storage?: Store; draftKey?: string } = {}) {
  const fallback = mapStorage();
  const values = fallback.values;
  let scheduled: (() => void) | undefined;
  const delays: number[] = [];
  const statuses: string[] = [];
  const errors: unknown[] = [];
  const draftKey = extra.draftKey ?? "nowment:user_alice:journal:2026-09-07";
  const saver = createAutosaver({
    draftKey, save, storage: extra.storage ?? fallback, verify: extra.verify, base: extra.base,
    onStatus: (value, error) => { statuses.push(value); errors.push(error); },
    setTimer: (callback, delay) => { scheduled = callback; delays.push(delay); return 1; },
    clearTimer: () => { scheduled = undefined; }
  });
  const fire = async () => { scheduled?.(); await tick(); await tick(); };
  return { saver, values, statuses, errors, draftKey, delays, fire, scheduled: () => scheduled };
}

test("input stores the newest value under the identity-scoped draft key", () => {
  const { saver, values, draftKey } = setup(async () => {});
  saver.input("first");
  saver.input("latest");
  assert.equal(values.get(draftKey), "latest");
  assert.equal(saver.hasPending(), true);
});

test("one save runs at a time and the newer value starts when the first settles", async () => {
  const saves: string[] = [];
  let finishFirst!: () => void;
  const first = new Promise<void>((resolve) => { finishFirst = resolve; });
  const { saver, values, draftKey } = setup(async (value) => {
    saves.push(value);
    if (value === "first") await first;
  });
  saver.input("first");
  const pending = saver.flush();
  saver.input("second");
  await saver.flush();
  assert.deepEqual(saves, ["first"]);
  finishFirst();
  await pending;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saves, ["first", "second"]);
  assert.equal(values.has(draftKey), false);
});

test("a saved value clears the draft only if that exact value is still current", async () => {
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  const { saver, values, draftKey } = setup(async () => { await waiting; });
  saver.input("first");
  const pending = saver.flush();
  saver.input("second");
  finish();
  await pending;
  assert.equal(values.get(draftKey), "second");
});

test("failure retains the draft and flush retries it", async () => {
  let attempts = 0;
  const { saver, values, statuses, draftKey } = setup(async () => {
    if (++attempts === 1) throw Error("offline");
  });
  saver.input("keep me");
  await saver.flush();
  assert.equal(values.get(draftKey), "keep me");
  assert.equal(statuses.at(-1), "Save failed");
  await saver.flush();
  assert.equal(attempts, 2);
  assert.equal(values.has(draftKey), false);
  assert.equal(statuses.at(-1), "Saved securely");
});

test("cancel prevents a queued value from saving", async () => {
  const saves: string[] = [];
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  const { saver, values, draftKey } = setup(async (value) => { saves.push(value); await waiting; });
  saver.input("first");
  const pending = saver.flush();
  saver.input("second");
  saver.cancel();
  finish();
  await pending;
  assert.deepEqual(saves, ["first"]);
  assert.equal(values.get(draftKey), "second");
});

test("revisiting the same draft waits for its canceled in-flight write", async () => {
  const draftKey = "nowment:user_alice:journal:2026-09-07";
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); }
  };
  const started: string[] = [];
  let server = "";
  let releaseOld!: () => void;
  const oldWrite = new Promise<void>((resolve) => { releaseOld = resolve; });
  const makeSaver = () => createAutosaver({
    draftKey, storage, onStatus: () => {},
    save: async (value) => {
      started.push(value);
      if (value === "old") await oldWrite;
      server = value;
    }
  });
  const oldSaver = makeSaver();
  oldSaver.input("old");
  const oldPending = oldSaver.flush();
  oldSaver.cancel();
  const newSaver = makeSaver();
  newSaver.input("new");
  const newPending = newSaver.flush();
  await Promise.resolve();
  assert.deepEqual(started, ["old"]);
  assert.equal(values.get(draftKey), "new");
  releaseOld();
  await Promise.all([oldPending, newPending]);
  assert.deepEqual(started, ["old", "new"]);
  assert.equal(server, "new");
  assert.equal(values.has(draftKey), false);
});

test("a save that succeeds after cancel still clears its own draft and base, without UI callbacks", async () => {
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  let server = "v0";
  const { saver, values, statuses, draftKey } = setup(async () => { await waiting; server = "v1"; }, { base: () => server });
  saver.input("left behind");
  const pending = saver.flush();
  assert.equal(values.get(`${draftKey}:base`), "v0");
  saver.cancel();
  const before = statuses.length;
  finish();
  await pending;
  assert.equal(values.has(draftKey), false);
  assert.equal(values.has(`${draftKey}:base`), false);
  assert.equal(statuses.length, before);
  assert.equal(saver.hasPending(), false);
});

test("a save that succeeds after cancel keeps a draft that no longer matches what was saved", async () => {
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  const { saver, values, draftKey } = setup(async () => { await waiting; }, { base: () => "v0" });
  saver.input("saved");
  const pending = saver.flush();
  saver.cancel();
  values.set(draftKey, "another tab");
  finish();
  await pending;
  assert.equal(values.get(draftKey), "another tab");
  assert.equal(values.get(`${draftKey}:base`), "v0");
});

test("another tab's draft written mid-save keeps its old base and this tab settles as saved", async () => {
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  let server = "v0";
  const { saver, values, statuses, draftKey } = setup(async () => { await waiting; server = "v1"; }, { base: () => server });
  saver.input("tab A");
  const pending = saver.flush();
  values.set(draftKey, "tab B");
  finish();
  await pending;
  await tick();
  assert.equal(values.get(draftKey), "tab B");
  assert.equal(values.get(`${draftKey}:base`), "v0");
  assert.equal(statuses.at(-1), "Saved securely");
  assert.equal(saver.hasPending(), false);
});

const accountChanged = () => new Error("Your account changed. Reload to continue.");
const offlineError = () => new TypeError("Failed to fetch");

for (const [name, failure] of [["TypeError", offlineError], ["503", () => Object.assign(new Error("x"), { status: 503 })]] as const) {
  test(`unreachable ${name} failures back off from 2 s to 60 s and keep the draft`, async () => {
    const { saver, values, statuses, delays, draftKey, fire } = setup(async () => { throw failure(); });
    saver.input("keep");
    await saver.flush();
    for (let i = 0; i < 3; i++) await fire();
    assert.deepEqual(statuses.filter((status) => status !== "Saving"), ["Offline", "Offline", "Offline", "Offline"]);
    assert.deepEqual(delays.slice(1), [2000, 4000, 8000, 16000]);
    for (let i = 0; i < 6; i++) await fire();
    assert.equal(delays.at(-1), 60000);
    assert.equal(values.get(draftKey), "keep");
  });
}

test("server rejections are plain failures with no backoff", async () => {
  for (const failure of [new Error("Request failed."), Object.assign(new Error("x"), { status: 500 }), new Error("You are signed out.")]) {
    const { saver, statuses, delays } = setup(async () => { throw failure; });
    saver.input("keep");
    const before = delays.length;
    await saver.flush();
    assert.equal(statuses.at(-1), "Save failed");
    assert.equal(delays.length, before);
  }
});

test("offline typing shows no Saving, keeps the backoff count and does not re-save at once", async () => {
  const { saver, statuses, delays, fire } = setup(async () => { throw offlineError(); });
  saver.input("a");
  await saver.flush();
  await fire();
  const offlineAt = statuses.length;
  saver.input("x");
  await fire();
  assert.equal(statuses.slice(offlineAt).includes("Saving"), false);
  assert.equal(delays.at(-1), 8000);

  const saves: string[] = [];
  let reject!: (error: unknown) => void;
  const pending = new Promise<void>((_, fail) => { reject = fail; });
  const second = setup(async (value) => { saves.push(value); await pending; });
  second.saver.input("one");
  const flushing = second.saver.flush();
  second.saver.input("two");
  reject(offlineError());
  await flushing;
  await tick();
  await tick();
  assert.deepEqual(saves, ["one"]);
  assert.equal(second.statuses.at(-1), "Offline");
});

test("retry only acts when offline and idle, and restarts the backoff", async () => {
  let verifies = 0;
  let saves = 0;
  let hold: Promise<void> | undefined;
  const { saver, delays, fire } = setup(async () => {
    saves++;
    if (hold) await hold;
    throw offlineError();
  }, { verify: async () => { verifies++; } });
  saver.input("a");
  saver.retry();
  await tick();
  assert.equal(saves, 0);

  await saver.flush();
  assert.deepEqual(delays.slice(1), [2000]);
  let release!: () => void;
  hold = new Promise<void>((resolve) => { release = resolve; });
  const firing = fire();
  await tick();
  saver.retry();
  await tick();
  assert.equal(saves, 2);
  hold = undefined;
  release();
  await firing;
  await tick();
  assert.deepEqual(delays.slice(1), [2000, 4000]);

  verifies = 0;
  saver.retry();
  await tick();
  await tick();
  assert.equal(verifies, 1);
  assert.equal(saves, 3);
  assert.equal(delays.at(-1), 2000);
});

test("a successful save after Offline clears the draft and its base and resets the backoff", async () => {
  let fail = true;
  const { saver, values, statuses, delays, draftKey, fire } = setup(async () => { if (fail) throw offlineError(); }, { base: () => "t1" });
  saver.input("keep");
  await saver.flush();
  assert.equal(values.get(`${draftKey}:base`), "t1");
  fail = false;
  await fire();
  assert.equal(statuses.at(-1), "Saved securely");
  assert.equal(values.has(draftKey), false);
  assert.equal(values.has(`${draftKey}:base`), false);
  fail = true;
  saver.input("more");
  await saver.flush();
  assert.equal(delays.at(-1), 2000);
});

test("cancel during backoff clears the timer and the captured callback does nothing", async () => {
  let saves = 0;
  const { saver, scheduled } = setup(async () => { saves++; throw offlineError(); });
  saver.input("keep");
  await saver.flush();
  const captured = scheduled();
  assert.ok(captured);
  saver.cancel();
  assert.equal(scheduled(), undefined);
  captured();
  await tick();
  assert.equal(saves, 1);
});

test("an account change found by verify stops every later save", async () => {
  const state: { verifyError?: Error } = {};
  let saves = 0;
  const { saver, statuses, delays, fire } = setup(async () => { saves++; throw offlineError(); }, {
    verify: async () => { if (state.verifyError) throw state.verifyError; }
  });
  saver.input("x");
  await saver.flush();
  const before = delays.length;
  state.verifyError = accountChanged();
  await fire();
  assert.equal(saves, 1);
  assert.equal(statuses.at(-1), "Account changed");
  assert.equal(delays.length, before);
  saver.input("y");
  await fire();
  assert.equal(saves, 1);
});

test("an unreachable verify goes Offline and backs off; typing never verifies", async () => {
  let saves = 0;
  const offline = setup(async () => { saves++; }, { verify: async () => { throw offlineError(); } });
  offline.saver.input("x");
  await offline.saver.flush();
  assert.equal(saves, 0);
  assert.equal(offline.statuses.at(-1), "Offline");
  assert.equal(offline.delays.at(-1), 2000);

  let verifies = 0;
  const typing = setup(async () => { saves++; }, { verify: async () => { verifies++; } });
  typing.saver.input("x");
  await typing.fire();
  assert.equal(verifies, 0);
  assert.equal(saves, 1);
});

test("a verify that gets no answer in time goes Offline and backs off like an unreachable one", async () => {
  let saves = 0;
  const timeout = () => Object.assign(new Error("Nowment is taking too long to answer. Check your connection and try again."), { status: 0, code: "timeout" });
  const slow = setup(async () => { saves++; }, { verify: async () => { throw timeout(); } });
  slow.saver.input("x");
  await slow.saver.flush();
  assert.equal(saves, 0);
  assert.equal(slow.statuses.at(-1), "Offline");
  assert.equal(slow.delays.at(-1), 2000);
});

test("an adopted session draft is pending and flushes", async () => {
  const draftKey = "nowment:user_alice:journal:2026-09-07";
  const session = mapStorage(new Map([[draftKey, "adopted"]]));
  const local = mapStorage();
  adoptSessionDraft(draftKey, session, local);
  const saves: string[] = [];
  const { saver } = setup(async (value) => { saves.push(value); }, { storage: local });
  assert.equal(saver.hasPending(), true);
  await saver.flush();
  assert.deepEqual(saves, ["adopted"]);
});

test("a draft removed from storage is no longer pending and never saved", async () => {
  let saves = 0;
  const { saver, values, draftKey, fire } = setup(async () => { saves++; throw offlineError(); });
  saver.input("x");
  await saver.flush();
  values.delete(draftKey);
  assert.equal(saver.hasPending(), false);
  await fire();
  saver.retry();
  await tick();
  assert.equal(saves, 1);
});

test("a full storage does not break typing, but an unreachable save is then a plain failure", async () => {
  const saves: string[] = [];
  const full = {
    getItem: () => null,
    setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
    removeItem: () => {}
  };
  const { saver, statuses, fire } = setup(async (value) => { saves.push(value); throw offlineError(); }, { storage: full });
  assert.doesNotThrow(() => saver.input("x"));
  await fire();
  assert.deepEqual(saves, ["x"]);
  assert.equal(statuses.at(-1), "Save failed");
});

const storageFull = () => Object.assign(new Error("Your Nowment storage is full."), { status: 413, code: "storage_full" });
const outdated = () => Object.assign(new Error("Nowment has been updated. Reload to continue."), { status: 426, code: "client_outdated" });

test("AC-8 storage_full is a plain failure that keeps the draft", async () => {
  const failure = storageFull();
  const { saver, values, statuses, errors, draftKey, delays } = setup(async () => { throw failure; });
  saver.input("keep me");
  const scheduled = delays.length;
  await saver.flush();
  assert.equal(statuses.at(-1), "Save failed");
  assert.equal(errors.at(-1), failure);
  assert.equal(values.get(draftKey), "keep me");
  assert.equal(delays.length, scheduled);
});

test("AC-8 saveFailureMessage", () => {
  assert.equal(saveFailureMessage({ code: "storage_full", message: "m" }), "m");
  assert.equal(saveFailureMessage({ code: "x", message: "m" }), "Save failed");
  assert.equal(saveFailureMessage(new Error("m")), "Save failed");
  assert.equal(saveFailureMessage(null), "Save failed");
  assert.equal(saveFailureMessage(Object.assign(new Error(""), { code: "storage_full" })), "Save failed");
});

test("AC-17 client_outdated stops the saver", async () => {
  let saves = 0;
  const { saver, values, statuses, draftKey, fire } = setup(async () => { saves++; throw outdated(); });
  saver.input("x");
  await saver.flush();
  assert.equal(statuses.at(-1), "Outdated");
  assert.equal(statuses.includes("Save failed"), false);
  assert.equal(saves, 1);
  await saver.flush();
  assert.equal(saves, 1);
  const before = statuses.length;
  saver.input("more");
  assert.equal(values.get(draftKey), "more");
  await fire();
  assert.equal(saves, 1);
  assert.equal(statuses.slice(before).includes("Saving"), false);
});

test("AC-36 an outdated saver has nothing pending", async () => {
  const outdatedSaver = setup(async () => { throw outdated(); });
  outdatedSaver.saver.input("x");
  await outdatedSaver.saver.flush();
  assert.equal(outdatedSaver.saver.hasPending(), false);
  outdatedSaver.saver.input("more");
  assert.equal(outdatedSaver.values.get(outdatedSaver.draftKey), "more");
  assert.equal(outdatedSaver.saver.hasPending(), false);

  const full = setup(async () => { throw storageFull(); });
  full.saver.input("x");
  await full.saver.flush();
  assert.equal(full.saver.hasPending(), true);
});

test("AC-36 an outdated saver whose draft never reached storage still has something pending", async () => {
  const storage = {
    getItem: () => null,
    setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
    removeItem: () => {}
  };
  const { saver, statuses } = setup(async () => { throw outdated(); }, { storage });
  saver.input("x");
  await saver.flush();
  assert.equal(statuses.at(-1), "Outdated");
  assert.equal(saver.hasPending(), true);
});

test("AC-39 busy is retried", async () => {
  let saves = 0;
  const { saver, statuses, fire, scheduled } = setup(async () => {
    if (++saves === 1) throw Object.assign(new Error("Nowment is busy. Try again in a moment."), { status: 503, code: "busy" });
  });
  saver.input("x");
  await saver.flush();
  assert.ok(statuses.includes("Offline"));
  assert.ok(scheduled());
  await fire();
  assert.equal(saves, 2);
  assert.equal(statuses.at(-1), "Saved securely");
});

test("the base is written with the first draft and refreshed when a save leaves a newer draft", async () => {
  let base = "t1";
  let release!: () => void;
  const first = new Promise<void>((resolve) => { release = resolve; });
  const { saver, values, draftKey } = setup(async (value) => {
    if (value === "a") await first;
    else await new Promise(() => {});
  }, { base: () => base });
  saver.input("a");
  assert.equal(values.get(`${draftKey}:base`), "t1");
  base = "t2";
  const pending = saver.flush();
  saver.input("b");
  assert.equal(values.get(`${draftKey}:base`), "t1");
  base = "t3";
  release();
  await pending;
  assert.equal(values.get(draftKey), "b");
  assert.equal(values.get(`${draftKey}:base`), "t3");
});

test("watchReconnect retries on online and visible, and cleans up", () => {
  const target = () => {
    const listeners = new Map<string, EventListener>();
    return {
      listeners,
      visibilityState: "visible" as DocumentVisibilityState,
      addEventListener: (type: string, listener: EventListener) => { listeners.set(type, listener); },
      removeEventListener: (type: string, listener: EventListener) => { if (listeners.get(type) === listener) listeners.delete(type); }
    };
  };
  const win = target();
  const doc = target();
  let retries = 0;
  const stop = watchReconnect(win as never, doc as never, () => { retries++; });
  win.listeners.get("online")?.(new Event("online"));
  doc.listeners.get("visibilitychange")?.(new Event("visibilitychange"));
  assert.equal(retries, 2);
  doc.visibilityState = "hidden";
  doc.listeners.get("visibilitychange")?.(new Event("visibilitychange"));
  assert.equal(retries, 2);
  stop();
  assert.equal(win.listeners.size, 0);
  assert.equal(doc.listeners.size, 0);
});

let lastKey = 0;
const alone = (save: (value: string) => Promise<void>, extra: Parameters<typeof setup>[1] = {}) => setup(save, { ...extra, draftKey: `nowment:user_alice:thought:${++lastKey}` });

test("leaving sends words still waiting for the pause, without UI callbacks, and clears their draft", async () => {
  const saves: string[] = [];
  const { saver, values, statuses, draftKey, scheduled } = alone(async (value) => { saves.push(value); }, { base: () => "v0" });
  saver.input("last words");
  const before = statuses.length;
  saver.leave();
  assert.deepEqual(saves, ["last words"]);
  assert.equal(scheduled(), undefined);
  await tick();
  assert.equal(values.has(draftKey), false);
  assert.equal(values.has(`${draftKey}:base`), false);
  assert.equal(statuses.length, before);
  saver.leave();
  saver.input("too late");
  assert.deepEqual(saves, ["last words"]);
});

test("leaving during a save sends the newer words after it, on the base that save returned", async () => {
  const sent: string[][] = [];
  let server = "v0";
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  const { saver, values, draftKey } = alone(async (value) => {
    sent.push([value, server]);
    if (value === "first") { await waiting; server = "v1"; return; }
    throw offlineError();
  }, { base: () => server });
  saver.input("first");
  const pending = saver.flush();
  saver.input("first and more");
  saver.leave();
  assert.equal(writesLeftBehind.has(draftKey), true);
  finish();
  await pending;
  await tick();
  assert.deepEqual(sent, [["first", "v0"], ["first and more", "v1"]]);
  assert.equal(values.get(draftKey), "first and more");
  assert.equal(values.get(`${draftKey}:base`), "v1");
  assert.equal(writesLeftBehind.has(draftKey), false);
});

test("leaving sends nothing when nothing waits, a save was refused, the account changed or the draft is gone", async () => {
  const count = async (prepare: (made: ReturnType<typeof setup>) => Promise<void>, save: () => Promise<void> = async () => {}, verify?: () => Promise<void>) => {
    let saves = 0;
    const made = alone(async () => { saves++; await save(); }, { verify });
    await prepare(made);
    const before = saves;
    made.saver.leave();
    await tick();
    return saves - before;
  };
  assert.equal(await count(async () => {}), 0);
  assert.equal(await count(async ({ saver }) => { saver.input("x"); await saver.flush(); }), 0);
  assert.equal(await count(async ({ saver }) => { saver.input("x"); await saver.flush(); }, async () => { throw storageFull(); }), 0);
  assert.equal(await count(async ({ saver }) => { saver.input("x"); await saver.flush(); saver.input("y"); }, async () => {}, async () => { throw accountChanged(); }), 0);
  assert.equal(await count(async ({ saver, values, draftKey }) => { saver.input("x"); values.delete(draftKey); }), 0);
});

test("leaving while offline checks the account before its one last try, and a failure keeps the draft", async () => {
  const calls: string[] = [];
  const { saver, values, draftKey } = alone(async (value) => { calls.push(value); throw offlineError(); }, { verify: async () => { calls.push("verify"); } });
  saver.input("a");
  await saver.flush();
  saver.input("ab");
  calls.length = 0;
  saver.leave();
  await tick();
  assert.deepEqual(calls, ["verify", "ab"]);
  assert.equal(values.get(draftKey), "ab");
});

test("words another tab wrote while the last ones waited their turn are left alone", async () => {
  const saves: string[] = [];
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  const { saver, values, draftKey } = alone(async (value) => { saves.push(value); await waiting; });
  saver.input("first");
  const pending = saver.flush();
  saver.input("second");
  saver.leave();
  values.set(draftKey, "another tab");
  finish();
  await pending;
  await tick();
  assert.deepEqual(saves, ["first"]);
  assert.equal(values.get(draftKey), "another tab");
});

test("going to the background sends waiting words once and leaves a backoff alone", async () => {
  const saves: string[] = [];
  const online = alone(async (value) => { saves.push(value); });
  online.saver.send();
  assert.deepEqual(saves, []);
  online.saver.input("x");
  online.saver.send();
  online.saver.send();
  await tick();
  assert.deepEqual(saves, ["x"]);
  assert.equal(online.statuses.at(-1), "Saved securely");

  let tries = 0;
  const offline = alone(async () => { tries++; throw offlineError(); });
  offline.saver.input("x");
  await offline.saver.flush();
  offline.saver.send();
  await tick();
  assert.equal(tries, 1);
});

test("the next load of the same draft waits for the last save, but not for ever", async () => {
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  const { saver, draftKey } = alone(async () => { await waiting; });
  await writeSettled(draftKey);
  saver.input("x");
  saver.leave();
  let ended = 0;
  const stop = writesLeftBehind.watch(() => { ended++; });
  await writeSettled(draftKey, 5);
  let settled = false;
  const load = writeSettled(draftKey).then(() => { settled = true; });
  await tick();
  assert.equal(settled, false);
  finish();
  await load;
  await tick();
  assert.equal(ended, 1);
  stop();
});

test("a new thought saved after it was left leaves no created marker behind", async () => {
  for (const sending of [false, true]) {
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => { finish = resolve; });
    const { saver, values, draftKey } = alone(async () => { values.set(`${draftKey}:created`, "12"); await waiting; });
    saver.input("new thought");
    const pending = sending ? saver.flush() : Promise.resolve();
    saver.leave();
    finish();
    await pending;
    await tick();
    assert.deepEqual([...values.keys()], []);
  }
});
