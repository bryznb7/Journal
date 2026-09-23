import assert from "node:assert/strict";
import test from "node:test";
import { createThoughtSave, isThoughtId, parseThoughtDraft } from "../lib/thoughts";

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
