import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createThoughtSave, forgetThoughtCreate, isThoughtId, parseThoughtDraft, typeChipClass } from "../lib/thoughts";
import { createThoughtFilterNavigation } from "../features/thoughts/thought-list-page";

test("search blur to the unchanged type selector applies the edited query once", () => {
  const visited: string[] = [];
  const queued: { run?: () => void } = {};
  const filters = createThoughtFilterNavigation(
    (query, typeId) => visited.push(`${query}|${typeId}`),
    (callback) => { queued.run = callback; return 1; },
    () => { queued.run = undefined; }
  );
  filters.blurSearch("new words", "7", "old words");
  assert.deepEqual(visited, []);
  queued.run?.();
  assert.deepEqual(visited, ["new words|7"]);

  filters.blurSearch("next words", "7", "new words");
  filters.apply("next words", "8");
  queued.run?.();
  assert.deepEqual(visited, ["new words|7", "next words|8"]);
});

test("New thought activation cancels a search blur before list navigation", () => {
  const visited: string[] = [];
  const queued: { run?: () => void } = {};
  const filters = createThoughtFilterNavigation(
    (query, typeId) => visited.push(`${query}|${typeId}`),
    (callback) => { queued.run = callback; return 1; },
    () => { queued.run = undefined; }
  );
  filters.blurSearch("edited", "7", "old");
  filters.activateLink();
  queued.run?.();
  assert.deepEqual(visited, []);

  filters.prepareLink();
  filters.blurSearch("edited", "7", "old");
  queued.run?.();
  assert.deepEqual(visited, []);
  filters.activateLink();
});

test("new thoughts create once then update the returned ID", async () => {
  const calls: string[] = [];
  const created: number[] = [];
  const save = createThoughtSave(async (path) => {
    calls.push(path);
    return { id: 17 };
  }, null, (id) => { created.push(id); });
  await save(JSON.stringify({ typeId: null, title: null, content: "First" }));
  await save(JSON.stringify({ typeId: null, title: "Named", content: "Second" }));
  assert.deepEqual(calls, ["/api/thoughts", "/api/thoughts/17"]);
  assert.deepEqual(created, [17]);
});

function mapStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
}

const draftKey = "daybook:7:thought:new";
const createdKey = `${draftKey}:created`;
const draftValue = '{"typeId":null,"title":null,"content":"First"}';

test("revisiting a new draft after its POST completes updates the created thought", async () => {
  const calls: string[] = [];
  const storage = mapStorage();
  const request = async (path: string) => { calls.push(path); return { id: 21 }; };
  const first = createThoughtSave(request, null, () => {}, "daybook:one:thought:new", storage);
  const revisit = createThoughtSave(request, null, () => {}, "daybook:one:thought:new", storage);
  await first('{"typeId":null,"title":null,"content":"First"}');
  await revisit('{"typeId":null,"title":null,"content":"Second"}');
  assert.deepEqual(calls, ["/api/thoughts", "/api/thoughts/21"]);
});

test("AC-15: an offline new thought rejects with a TypeError before any POST", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  });
  const storage = mapStorage();
  let requests = 0;
  const save = createThoughtSave(async () => { requests++; return { id: 17 }; }, null, () => {}, draftKey, storage);
  await assert.rejects(save(draftValue), TypeError);
  assert.equal(requests, 0);
  assert.equal(storage.map.has(createdKey), false);
});

test("AC-16: a sent POST that fails is never auto-retryable", async () => {
  for (const failure of [new TypeError("fetch failed"), Object.assign(new Error("x"), { status: 503 })]) {
    const storage = mapStorage();
    const save = createThoughtSave(async () => { throw failure; }, null, () => {}, draftKey, storage);
    await assert.rejects(save(draftValue), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error instanceof TypeError, false);
      assert.equal(error.message, "Save failed.");
      assert.equal((error as { status?: number }).status, undefined);
      return true;
    });
    assert.equal(storage.map.get(createdKey), "sending");
  }

  const rejected = mapStorage();
  const save400 = createThoughtSave(async () => { throw Object.assign(new Error("x"), { status: 400 }); }, null, () => {}, draftKey, rejected);
  await assert.rejects(save400(draftValue), (error: unknown) => {
    assert.equal((error as Error).message, "x");
    assert.equal((error as { status?: number }).status, 400);
    return true;
  });
  assert.equal(rejected.map.has(createdKey), false);

  const put = createThoughtSave(async () => { throw new TypeError("fetch failed"); }, 5, () => {}, draftKey, mapStorage());
  await assert.rejects(put(draftValue), TypeError);
});

test("AC-17 a 426 POST rethrows client_outdated", async () => {
  const storage = mapStorage();
  const save = createThoughtSave(async () => { throw Object.assign(new Error("Reload"), { status: 426, code: "client_outdated" }); }, null, () => {}, draftKey, storage);
  await assert.rejects(save(draftValue), (error: unknown) => (error as { code?: string }).code === "client_outdated");
  assert.equal(storage.map.has(createdKey), false);
});

test("AC-39 a busy 503 POST is retryable", async () => {
  const storage = mapStorage();
  const busy = Object.assign(new Error("Dearo is busy. Try again in a moment."), { status: 503, code: "busy" });
  const save = createThoughtSave(async () => { throw busy; }, null, () => {}, draftKey, storage);
  await assert.rejects(save(draftValue), (error: unknown) => {
    assert.equal(error, busy);
    assert.equal((error as { status?: number }).status, 503);
    assert.equal((error as { code?: string }).code, "busy");
    return true;
  });
  assert.equal(storage.map.has(createdKey), false);
});

test("an uncertain POST marker blocks any further POST until the marker is cleared", async () => {
  const storage = mapStorage();
  storage.setItem(createdKey, "sending");
  let posts = 0;
  const save = createThoughtSave(async () => { posts++; return { id: 9 }; }, null, () => {}, draftKey, storage);
  await assert.rejects(save(draftValue), /Save failed/);
  assert.equal(posts, 0);
  storage.removeItem(createdKey);
  await save(draftValue);
  assert.equal(posts, 1);
});

test("AC-29: a persisted created id turns the next save into a PUT", async () => {
  const storage = mapStorage();
  storage.setItem(createdKey, "42");
  const calls: string[] = [];
  const created: number[] = [];
  const save = createThoughtSave(async (path, init) => { calls.push(`${init.method} ${path}`); return { id: 42 }; }, null, (id) => { created.push(id); }, draftKey, storage);
  await save(draftValue);
  assert.deepEqual(calls, ["PUT /api/thoughts/42"]);
  assert.deepEqual(created, [42]);

  const fresh = mapStorage();
  await createThoughtSave(async () => ({ id: 17 }), null, () => {}, draftKey, fresh)(draftValue);
  assert.equal(fresh.map.get(createdKey), "17");
  forgetThoughtCreate(draftKey, fresh);
  assert.equal(fresh.map.has(createdKey), false);
});

test("malformed draft JSON is rejected before a request", async () => {
  let requests = 0;
  const save = createThoughtSave(async () => { requests++; return { id: 17 }; }, null, () => {});
  await assert.rejects(save("{broken"), /Invalid thought draft/);
  assert.throws(() => parseThoughtDraft("{broken"), /Invalid thought draft/);
  assert.equal(requests, 0);
});

test("thought routes and created IDs require positive decimal safe integers", async () => {
  for (const value of ["1", "17", "9007199254740991"]) assert.equal(isThoughtId(value), true);
  for (const value of ["0", "-1", "+1", "01", "1.0", "1e2", "abc", "9007199254740992"]) assert.equal(isThoughtId(value), false);
  const save = createThoughtSave(async () => ({ id: 0 }), null, () => {});
  await assert.rejects(save('{"typeId":null,"title":null,"content":"First"}'), /Invalid thought ID/);
});

test("type chip colours cycle through three colours by type order, then fall back to muted", () => {
  const types = [{ id: 10 }, { id: 11 }, { id: 12 }, { id: 13 }, { id: 14 }];
  assert.deepEqual([10, 11, 12, 13, 14].map((id) => typeChipClass(types, id)), ["chip-0", "chip-1", "chip-2", "", "chip-0"]);
  assert.equal(typeChipClass(types, null), "");
  assert.equal(typeChipClass(types, 99), "");
});

// The editor page needs the router and the shell context, so these check its source like the other page tests.
const editorSource = () => readFileSync(new URL("../features/thoughts/thought-editor-page.tsx", import.meta.url), "utf8");

test("after a new thought is created, the editor locks until it leaves, so no keystroke rewrites the new-thought draft", () => {
  const source = editorSource();
  assert.match(source, /createdId\.current = null;\s+\/\/[^\n]*\s+setLeaving\(true\);\s+forgetThoughtCreate\(draftKey\);\s+router\.replace\(/);
  assert.match(source, /const ready = [^;]*&& !leaving;/);
});

test("a corrupt thought draft can be discarded, which unlocks the editor", () => {
  const source = editorSource();
  const notice = source.slice(source.indexOf("Your saved draft could not be read."));
  assert.match(notice, /<button type="button" onClick=\{discardCorruptDraft\}>Discard draft<\/button>/);
  const discard = source.slice(source.indexOf("const discardCorruptDraft"), source.indexOf("const discardCorruptDraft") + 300);
  assert.match(discard, /removeDraft\(localStorage, draftKey\)/);
  assert.match(discard, /setCorruptDraft\(null\)/);
});
