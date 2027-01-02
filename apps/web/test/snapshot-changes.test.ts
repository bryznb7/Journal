import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { importJournalKey } from "../lib/crypto";
import { loadJournal, type SealedBackup } from "../lib/snapshot";
import { applyChanges, rowHashes, rowMark, type BackupList } from "../lib/snapshot-changes";
import { createVault } from "../lib/vault";
import { fakeIndexedDb } from "./fake-indexed-db";

const LISTS: BackupList[] = ["dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"];
const at = "2026-09-02T08:00:00.000Z";
const later = "2026-09-02T09:00:00.000Z";
const sample = JSON.parse(readFileSync(new URL("../../api/internal/postgres/testdata/backup-changes.json", import.meta.url), "utf8")) as { document: SealedBackup; hashes: number[]; digest: string };

function hashesOf(bytes: ArrayBuffer): number[] {
  const view = new DataView(bytes);
  return Array.from({ length: bytes.byteLength / 4 }, (_, index) => view.getUint32(index * 4));
}

const rowsOf = (doc: SealedBackup) => LISTS.flatMap((list) => doc[list].map((row) => ({ list, row })));
const digestOf = (doc: SealedBackup) => createHash("sha256").update(rowsOf(doc).map(({ list, row }) => rowMark(list, row)).join("")).digest("base64url");

function changesFor(doc: SealedBackup, known: number[]) {
  const hashes = hashesOf(rowHashes(doc));
  const missing = new Set(rowsOf(doc).filter((_, index) => !known.includes(hashes[index])).map(({ row }) => row));
  const lists = Object.fromEntries(LISTS.map((list) => [list, (doc[list] as object[]).filter((row) => missing.has(row as never))]));
  return { ...doc, ...lists, removed: known.flatMap((hash, index) => hashes.includes(hash) ? [] : [index]), digest: digestOf(doc) };
}

async function server(userId: number, padding = 100_000) {
  const vault = createVault(await importJournalKey(new Uint8Array(32).fill(7)), userId);
  const db = fakeIndexedDb({ "nowment-keys": [] });
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: db.idb });
  const day = async (date: string, text: string, updatedAt = at) => ({ date, content: await vault.seal("journal", text.padEnd(padding), date), words: 1, excerpt: await vault.seal("journal-excerpt", text, date), place: null, createdAt: at, updatedAt });
  const state = {
    version: "6-1-a",
    doc: {
      schemaVersion: 6, exportedAt: at, settings: { appearanceMode: "system", accentColor: "green", birthDate: null }, thoughtTypes: [], thoughts: [], wishlistItems: [],
      dailyEntries: await Promise.all(["2026-09-01", "2026-09-02", "2026-09-03"].map((date) => day(date, `Day ${date}`)))
    } as unknown as SealedBackup
  };
  const asked: string[] = [];
  const answers = new Map<string, (body: ArrayBuffer) => Response | Promise<Response>>();
  const request = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const route = `${init?.method ?? "GET"} ${String(input)}`;
    const headers = new Headers(init?.headers);
    const ETag = `"${state.version}"`;
    const changesHeader = headers.get("X-Nowment-Changes");
    asked.push([route, headers.has("If-None-Match") && "if changed", changesHeader && `changes ${changesHeader}`].filter(Boolean).join(", "));
    const answer = answers.get(asked.at(-1)!);
    const body = init?.body as ArrayBuffer;
    if (answer) return answer(body);
    if (route === "POST /api/backup/changes") return Response.json(changesFor(state.doc, hashesOf(body)), { headers: { ETag } });
    if (headers.get("If-None-Match") === ETag) return new Response(null, { status: 304, headers: { ETag } });
    return changesHeader === "wanted" ? new Response(null, { status: 204 }) : Response.json(state.doc, { headers: { ETag } });
  };
  const edit = async (text: string) => {
    state.version = "6-2-b";
    state.doc = { ...state.doc, exportedAt: later, dailyEntries: [state.doc.dailyEntries[0], await day("2026-09-02", text, later), state.doc.dailyEntries[2]] };
  };
  return {
    state, answers, edit,
    saved: () => db.entries("nowment-keys")[`snapshot:${userId}`],
    load: async () => {
      const journal = await loadJournal(vault, request);
      return { ...journal, dailyEntries: journal.dailyEntries.map((entry) => ({ ...entry, content: entry.content.trimEnd() })) };
    },
    asked: () => asked.splice(0)
  };
}

const check = "GET /api/backup, if changed, changes wanted";
const changes = "POST /api/backup/changes";
const whole = "GET /api/backup";

test("row hashes and the digest match the API's for the shared sample", async () => {
  assert.deepEqual(hashesOf(rowHashes(sample.document)), sample.hashes);
  const nothing = { ...sample.document, dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: [], removed: [], digest: sample.digest };
  assert.deepEqual(await applyChanges(sample.document, nothing), sample.document);
});

test("after an edit only the changed day is downloaded, and the saved copy equals a whole download", async () => {
  const { state, edit, load, asked, saved } = await server(811);
  await load();
  assert.deepEqual(asked(), [whole]);
  await load();
  assert.deepEqual(asked(), [check]);
  await edit("Edited");
  const journal = await load();
  assert.deepEqual(asked(), [check, changes]);
  assert.deepEqual(journal.dailyEntries.map((entry) => entry.content), ["Day 2026-09-01", "Edited", "Day 2026-09-03"]);
  assert.equal(journal.exportedAt, later);
  assert.deepEqual(saved(), { etag: '"6-2-b"', doc: state.doc });
});

test("deleted rows leave the saved copy, and new rows take their place in order", async () => {
  const { state, load } = await server(812);
  const goal = (id: number) => ({ id, title: "", notes: "", timeframe: "custom" as const, category: "", progress: 0, startsOn: "2026-09-01", endsOn: "2026-09-02", completedAt: null, droppedAt: null, createdAt: at, updatedAt: at });
  state.doc = { ...state.doc, wishlistItems: [goal(2), goal(9), goal(10)] };
  await load();
  state.version = "6-2-b";
  state.doc = { ...state.doc, dailyEntries: state.doc.dailyEntries.slice(1), wishlistItems: [goal(2), goal(3), goal(10), goal(100)] };
  const journal = await load();
  assert.deepEqual(journal.dailyEntries.map((entry) => entry.date), ["2026-09-02", "2026-09-03"]);
  assert.deepEqual(journal.wishlistItems.map((item) => item.id), [2, 3, 10, 100]);
});

test("a small journal is asked for and downloaded whole, as before", async () => {
  const { edit, load, asked } = await server(813, 0);
  await load();
  await load();
  await edit("Edited");
  assert.equal((await load()).dailyEntries[1].content, "Edited");
  assert.deepEqual(asked(), [whole, `${whole}, if changed`, `${whole}, if changed`]);
});

test("the whole journal is downloaded when the changes cannot be used", async (t) => {
  const broken: [string, (body: object) => Response, string][] = [
    ["too much changed", () => Response.json({ error: { code: "too_many_changes", message: "" } }, { status: 413 }), "refused"],
    ["an unknown shape", () => Response.json({ rows: [] }), "mismatched"],
    ["another backup format", (body) => Response.json({ ...body, schemaVersion: 7 }, { headers: { ETag: '"7-2"' } }), "mismatched"],
    ["a digest that does not match", (body) => Response.json({ ...body, digest: "other" }, { headers: { ETag: '"6-2-b"' } }), "mismatched"],
    ["a missing row", (body) => Response.json({ ...body, dailyEntries: [] }, { headers: { ETag: '"6-2-b"' } }), "mismatched"],
    ["no tag", (body) => Response.json(body), "mismatched"]
  ];
  for (const [index, [name, answer, reason]] of broken.entries()) {
    await t.test(name, async () => {
      const { state, answers, edit, load, asked, saved } = await server(820 + index);
      await load();
      await edit("Edited");
      answers.set(changes, (body) => answer(changesFor(state.doc, hashesOf(body))));
      asked();
      assert.equal((await load()).dailyEntries[1].content, "Edited");
      assert.deepEqual(asked(), [check, changes, `${whole}, changes ${reason}`]);
      assert.deepEqual(saved(), { etag: '"6-2-b"', doc: state.doc });
    });
  }
});

test("an API that does not know the changes header answers as before", async () => {
  const { state, answers, edit, load, asked } = await server(830);
  await load();
  await edit("Edited");
  answers.set(check, () => Response.json(state.doc, { headers: { ETag: '"6-2"' } }));
  assert.equal((await load()).dailyEntries[1].content, "Edited");
  assert.deepEqual(asked(), [whole, check]);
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
