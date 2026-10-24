import assert from "node:assert/strict";
import test from "node:test";
import { createThoughtSave, isThoughtId, parseThoughtDraft, typeChipClass } from "../lib/thoughts";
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

test("revisiting a new draft after its POST completes updates the created thought", async () => {
  const calls: string[] = [];
  const request = async (path: string) => { calls.push(path); return { id: 21 }; };
  const first = createThoughtSave(request, null, () => {}, "daybook:one:thought:new");
  const revisit = createThoughtSave(request, null, () => {}, "daybook:one:thought:new");
  await first('{"typeId":null,"title":null,"content":"First"}');
  await revisit('{"typeId":null,"title":null,"content":"Second"}');
  assert.deepEqual(calls, ["/api/thoughts", "/api/thoughts/21"]);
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
