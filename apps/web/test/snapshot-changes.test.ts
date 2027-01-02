import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { importJournalKey } from "../lib/crypto";
import { fromBase64url } from "../lib/passkeys";
import { fetchSealedBackup, loadJournal, type SealedBackup } from "../lib/snapshot";
import { applyChanges, newestChange, rowHashes, rowMark, type BackupList } from "../lib/snapshot-changes";
import { createVault } from "../lib/vault";
import { fakeIndexedDb } from "./fake-indexed-db";

const LISTS: BackupList[] = ["dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"];
const at = "2026-09-02T08:00:00.000Z";
const later = "2026-09-02T09:00:00.000Z";
const sample = JSON.parse(readFileSync(new URL("../../api/internal/postgres/testdata/backup-changes.json", import.meta.url), "utf8")) as { document: SealedBackup; hashes: number[]; digest: string };

function hashesOf(text: string): number[] {
  const bytes = fromBase64url(text);
  const view = new DataView(bytes.buffer);
  return Array.from({ length: bytes.length / 4 }, (_, index) => view.getUint32(index * 4));
}

const rowsOf = (doc: SealedBackup) => LISTS.flatMap((list) => doc[list].map((row) => ({ list, row })));
const digestOf = (doc: SealedBackup) => createHash("sha256").update(rowsOf(doc).map(({ list, row }) => rowMark(list, row)).join("")).digest("base64url");

function changesFor(doc: SealedBackup, known: number[]) {
  const hashes = hashesOf(rowHashes(doc));
  const missing = new Set(rowsOf(doc).filter((_, index) => !known.includes(hashes[index])).map(({ row }) => row));
  const lists = Object.fromEntries(LISTS.map((list) => [list, (doc[list] as object[]).filter((row) => missing.has(row as never))]));
  return { ...doc, ...lists, removed: known.flatMap((hash, index) => hashes.includes(hash) ? [] : [index]), digest: digestOf(doc) };
}

async function server(userId: number) {
  const key = await importJournalKey(new Uint8Array(32).fill(7));
  const sealed = createVault(key, userId);
  let decrypted = 0;
  const vault = { ...sealed, open: (...args: Parameters<typeof sealed.open>) => { decrypted++; return sealed.open(...args); } };
  const db = fakeIndexedDb({ "nowment-keys": [] });
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: db.idb });
  const day = async (date: string, text: string, updatedAt = at) => ({ date, content: await vault.seal("journal", text, date), words: 1, excerpt: await vault.seal("journal-excerpt", text, date), place: null, createdAt: at, updatedAt });
  const state = {
    rev: 1,
    doc: {
      schemaVersion: 6, exportedAt: at, settings: { appearanceMode: "system", accentColor: "green", birthDate: null }, thoughtTypes: [], thoughts: [], wishlistItems: [],
      dailyEntries: await Promise.all(["2026-09-01", "2026-09-02", "2026-09-03"].map((date) => day(date, `Day ${date}`)))
    } as unknown as SealedBackup
  };
  const asked: string[] = [];
  const answers = new Map<string, (body: string) => Response | Promise<Response>>();
  const request = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), "https://nowment.test");
    const route = `${init?.method ?? "GET"} ${url.pathname}`;
    const headers = new Headers(init?.headers);
    const ETag = `"6-${state.rev}"`;
    const same = headers.get("If-None-Match") === ETag;
    asked.push(headers.has("If-None-Match") ? `${route} if changed` : route);
    await new Promise((resolve) => setTimeout(resolve));
    const answer = answers.get(route);
    if (answer) return answer(String(init?.body));
    if (route === "GET /api/backup/changes") return new Response(null, { status: same && url.searchParams.get("newest") === newestChange(state.doc) ? 304 : 204, headers: { ETag } });
    if (route === "POST /api/backup/changes") return Response.json(changesFor(state.doc, hashesOf((JSON.parse(String(init?.body)) as { rows: string }).rows)), { headers: { ETag } });
    return same ? new Response(null, { status: 304, headers: { ETag } }) : Response.json(state.doc, { headers: { ETag } });
  };
  const edit = async (text: string) => {
    state.rev++;
    state.doc = { ...state.doc, exportedAt: later, dailyEntries: [state.doc.dailyEntries[0], await day("2026-09-02", text, later), state.doc.dailyEntries[2]] };
  };
  return {
    state, answers, edit, vault,
    saved: () => db.entries("nowment-keys")[`snapshot:${userId}`],
    load: () => loadJournal(vault, request),
    fetch: () => fetchSealedBackup(userId, request),
    asked: () => asked.splice(0),
    decrypted: () => { const count = decrypted; decrypted = 0; return count; }
  };
}

const check = "GET /api/backup/changes if changed";
const changes = "POST /api/backup/changes";
const whole = "GET /api/backup";

test("row hashes and the digest match the API's for the shared sample", async () => {
  assert.deepEqual(hashesOf(rowHashes(sample.document)), sample.hashes);
  const nothing = { ...sample.document, dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: [], removed: [], digest: sample.digest };
  assert.deepEqual(await applyChanges(sample.document, nothing), sample.document);
});

test("after an edit only the changed day is downloaded and opened, and the saved copy equals a whole download", async () => {
  const { state, edit, load, asked, decrypted, saved } = await server(811);
  await load();
  assert.deepEqual(asked(), [whole]);
  assert.equal(decrypted(), 3);
  await load();
  assert.deepEqual(asked(), [check]);
  assert.equal(decrypted(), 0);
  await edit("Edited");
  const journal = await load();
  assert.deepEqual(asked(), [check, changes]);
  assert.deepEqual(journal.dailyEntries.map((entry) => entry.content), ["Day 2026-09-01", "Edited", "Day 2026-09-03"]);
  assert.equal(journal.exportedAt, later);
  assert.equal(decrypted(), 1);
  assert.deepEqual(saved(), { etag: '"6-2"', doc: state.doc });
});

test("deleted rows leave the saved copy, and new rows take their place in order", async () => {
  const { state, load } = await server(812);
  const goal = (id: number) => ({ id, title: "", notes: "", timeframe: "custom" as const, category: "", progress: 0, startsOn: "2026-09-01", endsOn: "2026-09-02", completedAt: null, droppedAt: null, createdAt: at, updatedAt: at });
  state.doc = { ...state.doc, wishlistItems: [goal(2), goal(9), goal(10)] };
  await load();
  state.rev++;
  state.doc = { ...state.doc, dailyEntries: state.doc.dailyEntries.slice(1), wishlistItems: [goal(2), goal(3), goal(10), goal(100)] };
  const journal = await load();
  assert.deepEqual(journal.dailyEntries.map((entry) => entry.date), ["2026-09-02", "2026-09-03"]);
  assert.deepEqual(journal.wishlistItems.map((item) => item.id), [2, 3, 10, 100]);
});

test("a repeated revision after a database restore still brings the other journal", async () => {
  const { state, edit, load } = await server(813);
  await load();
  await edit("Written after the restore");
  state.rev = 1;
  assert.equal((await load()).dailyEntries[1].content, "Written after the restore");
});

test("the whole journal is downloaded when the changes cannot be used", async (t) => {
  const broken: [string, (body: object) => Response][] = [
    ["too much changed", () => Response.json({ error: { code: "too_many_changes", message: "" } }, { status: 413 })],
    ["an unknown shape", () => Response.json({ rows: [] })],
    ["another backup format", (body) => Response.json({ ...body, schemaVersion: 7 }, { headers: { ETag: '"7-2"' } })],
    ["a digest that does not match", (body) => Response.json({ ...body, digest: "other" }, { headers: { ETag: '"6-2"' } })],
    ["a missing row", (body) => Response.json({ ...body, dailyEntries: [] }, { headers: { ETag: '"6-2"' } })],
    ["no tag", (body) => Response.json(body)]
  ];
  for (const [index, [name, answer]] of broken.entries()) {
    await t.test(name, async () => {
      const { state, answers, edit, load, asked, saved } = await server(820 + index);
      await load();
      await edit("Edited");
      answers.set(changes, (body) => answer(changesFor(state.doc, hashesOf((JSON.parse(body) as { rows: string }).rows))));
      asked();
      assert.equal((await load()).dailyEntries[1].content, "Edited");
      assert.deepEqual(asked(), [check, changes, whole]);
      assert.deepEqual(saved(), { etag: '"6-2"', doc: state.doc });
    });
  }
});

test("an API without the changes route is asked as before", async () => {
  const { answers, edit, load, asked } = await server(830);
  answers.set("GET /api/backup/changes", () => new Response(null, { status: 404 }));
  await load();
  await load();
  await edit("Edited");
  assert.equal((await load()).dailyEntries[1].content, "Edited");
  assert.deepEqual(asked(), [whole, check, `${whole} if changed`, check, `${whole} if changed`]);
});

test("changes cut off midway say so, leave the saved copy, and the next try brings them", async () => {
  const { answers, edit, load, saved } = await server(831);
  await load();
  const before = saved();
  await edit("Edited");
  answers.set(changes, () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new TextEncoder().encode('{"schemaVersion":6,')); controller.error(new TypeError("network error")); }
  }), { headers: { ETag: '"6-2"' } }));
  await assert.rejects(load(), { message: "Your journal did not finish downloading. Check your connection and try again.", status: 0, code: "incomplete" });
  assert.deepEqual(saved(), before);
  answers.clear();
  assert.equal((await load()).dailyEntries[1].content, "Edited");
});

test("a busy API is not asked for the whole journal", async () => {
  const { answers, edit, load, asked } = await server(832);
  await load();
  await edit("Edited");
  answers.set(changes, () => Response.json({ error: { code: "rate_limited", message: "Try again in a moment." } }, { status: 429 }));
  asked();
  await assert.rejects(load(), { message: "Try again in a moment.", status: 429, code: "rate_limited" });
  assert.deepEqual(asked(), [check, changes]);
});

test("searches started together share one download, and a later one still sees an edit made meanwhile", async () => {
  const { edit, load, asked } = await server(833);
  const first = load();
  const second = load();
  assert.equal(await first, await second);
  assert.deepEqual(asked(), [whole, check]);
  const early = load();
  await edit("Edited");
  const late = load();
  await early;
  assert.equal((await late).dailyEntries[1].content, "Edited");
});

test("a search that waited for a failed download makes its own", async () => {
  const { answers, load, asked } = await server(834);
  answers.set(whole, () => { answers.clear(); throw new TypeError("network error"); });
  const first = load();
  const second = load();
  await assert.rejects(first, { message: "network error" });
  assert.equal((await second).dailyEntries.length, 3);
  assert.deepEqual(asked(), [whole, whole]);
});
