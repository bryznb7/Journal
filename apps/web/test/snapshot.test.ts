import assert from "node:assert/strict";
import { test } from "node:test";
import { importJournalKey } from "../lib/crypto";
import { forgetOpenedJournal, loadJournal, type SealedBackup } from "../lib/snapshot";
import { createVault } from "../lib/vault";
import { fakeIndexedDb } from "./fake-indexed-db";

type Answer = { status?: number; etag?: string; body?: BodyInit | null };

const day = "2026-09-02";
const incomplete = { message: "Your journal did not finish downloading. Check your connection and try again.", status: 0, code: "incomplete" };

async function device(userId: number, snapshot?: unknown) {
  const vault = createVault(await importJournalKey(new Uint8Array(32).fill(7)), userId);
  const db = fakeIndexedDb({ "nowment-keys": snapshot ? [[`snapshot:${userId}`, snapshot]] : [] });
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: db.idb });
  const doc = {
    schemaVersion: 6, exportedAt: `${day}T00:00:00Z`, settings: {}, thoughtTypes: [], thoughts: [], wishlistItems: [],
    dailyEntries: [{ date: day, place: null, createdAt: `${day}T00:00:00Z`, updatedAt: `${day}T00:00:00Z`, words: 2, excerpt: "", content: await vault.seal("journal", "Kept text", day) }]
  } as unknown as SealedBackup;
  const sent: (string | null)[] = [];
  const load = async ({ status = 200, etag = '"new"', body = null }: Answer) => {
    const journal = await loadJournal(vault, async (path, init) => {
      if (String(path) !== "/api/backup") return new Response(null, { status: 404 });
      sent.push(new Headers(init?.headers).get("If-None-Match"));
      return new Response(body, { status, headers: { ETag: etag } });
    });
    return journal.dailyEntries.map((entry) => entry.content);
  };
  return { doc, sent, load, saved: () => db.entries("nowment-keys")[`snapshot:${userId}`] };
}

function cut(doc: SealedBackup): ReadableStream {
  const text = JSON.stringify(doc);
  let started = false;
  return new ReadableStream({
    pull(controller) {
      if (started) { controller.error(new TypeError("network error")); return; }
      started = true;
      controller.enqueue(new TextEncoder().encode(text.slice(0, text.length / 2)));
    }
  });
}

test("a journal download cut off midway says so, saves nothing, and the next try opens the journal", async () => {
  const { doc, sent, load, saved } = await device(801);
  await assert.rejects(load({ body: cut(doc) }), incomplete);
  assert.equal(saved(), undefined);
  assert.deepEqual(await load({ body: JSON.stringify(doc) }), ["Kept text"]);
  assert.deepEqual(sent, [null, null]);
  assert.deepEqual(saved(), { etag: '"new"', doc });
});

test("a cut-off download leaves the device's last whole copy in place", async () => {
  const { doc } = await device(802);
  const whole = { etag: '"old"', doc };
  const { sent, load, saved } = await device(802, whole);
  await assert.rejects(load({ body: cut(doc) }), incomplete);
  assert.deepEqual(saved(), whole);
  assert.deepEqual(await load({ status: 304, etag: '"old"' }), ["Kept text"]);
  assert.deepEqual(sent, ['"old"', '"old"']);
});

test("a device that saved a copy it cannot use downloads the journal again", async () => {
  for (const broken of [null, {}, { schemaVersion: 6 }, { schemaVersion: 5, dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: [] }]) {
    const { doc, sent, load, saved } = await device(803, { etag: '"new"', doc: broken });
    forgetOpenedJournal(803);
    assert.deepEqual(await load({ body: JSON.stringify(doc) }), ["Kept text"]);
    assert.deepEqual(sent, [null]);
    assert.deepEqual(saved(), { etag: '"new"', doc });
  }
});
