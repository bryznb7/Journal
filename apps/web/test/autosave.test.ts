import assert from "node:assert/strict";
import test from "node:test";
import { createAutosaver } from "../lib/autosave";

function setup(save: (value: string) => Promise<void>) {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); }
  };
  let scheduled: (() => void) | undefined;
  const statuses: string[] = [];
  const draftKey = "daybook:user_alice:journal:2026-09-07";
  const saver = createAutosaver({
    draftKey, save, storage, onStatus: (value) => statuses.push(value),
    setTimer: (callback) => { scheduled = callback; return 1; },
    clearTimer: () => { scheduled = undefined; }
  });
  return { saver, values, statuses, draftKey, fire: () => scheduled?.() };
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
  const draftKey = "daybook:user_alice:journal:2026-09-07";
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
