import assert from "node:assert/strict";
import test from "node:test";
import { backupPreview, loadMarkdownDocument } from "../lib/backup";

test("backup preview requires four arrays and returns only their counts", () => {
  assert.deepEqual(backupPreview({ dailyEntries: [{}], thoughtTypes: [{}, {}], thoughts: [], wishlistItems: [{}, {}, {}], extra: [1] }), {
    dailyEntries: 1, thoughtTypes: 2, thoughts: 0, wishlistItems: 3
  });
  for (const value of [null, [], "backup", {}, { dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: null }]) {
    assert.throws(() => backupPreview(value), /all four data arrays/);
  }
});

test("AC-2 loadMarkdownDocument requests the journal-only export", async () => {
  const paths: string[] = [];
  const doc = { schemaVersion: 4, dailyEntries: [] };
  const api = (async (path: string) => { paths.push(path); return doc; }) as never;
  assert.deepEqual(await loadMarkdownDocument(api), { doc });
  assert.deepEqual(paths, ["/api/backup?markdown=1"]);
});

test("AC-2 loadMarkdownDocument returns the error message or a fallback", async () => {
  const fail = (error: Error) => (async () => { throw error; }) as never;
  assert.deepEqual(await loadMarkdownDocument(fail(new Error("x"))), { error: "x" });
  assert.deepEqual(await loadMarkdownDocument(fail(new Error(""))), { error: "Unable to load entries." });
});

test("loadMarkdownDocument passes an abort signal through to the request", async () => {
  const inits: (RequestInit | undefined)[] = [];
  const api = (async (_path: string, init?: RequestInit) => { inits.push(init); return { schemaVersion: 4, dailyEntries: [] }; }) as never;
  const controller = new AbortController();
  await loadMarkdownDocument(api, controller.signal);
  await loadMarkdownDocument(api);
  assert.equal(inits[0]?.signal, controller.signal);
  assert.equal(inits[1], undefined);
});
