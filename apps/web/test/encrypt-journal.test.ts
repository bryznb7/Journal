import assert from "node:assert/strict";
import test from "node:test";
import type { ApiClient } from "../lib/api";
import { importJournalKey, isEnvelope, makeJournalKey } from "../lib/crypto";
import { encryptJournal, sealRows, type Progress } from "../lib/encrypt-journal";
import { createVault } from "../lib/vault";

const vault = async () => createVault(await importJournalKey(makeJournalKey()), 5);

test("each kind of plain row is sealed into the shape the API expects", async () => {
  const keys = await vault();
  const [entry] = await sealRows(keys, "entries", [{ date: "2024-01-02", content: "one two three", updatedAt: "2024-01-02T10:00:00.123456Z" }]) as Record<string, unknown>[];
  assert.equal(entry.date, "2024-01-02");
  assert.equal(entry.updatedAt, "2024-01-02T10:00:00.123456Z");
  assert.equal(entry.words, 3);
  assert.equal(await keys.open("journal", entry.content as string, "2024-01-02"), "one two three");
  assert.equal(await keys.open("journal-excerpt", entry.excerpt as string, "2024-01-02"), "one two three");
  const [version] = await sealRows(keys, "versions", [{ id: 9, date: "2024-01-02", content: "older" }]) as Record<string, unknown>[];
  assert.deepEqual(Object.keys(version).sort(), ["content", "excerpt", "id", "words"]);
  const [thought] = await sealRows(keys, "thoughts", [{ id: 3, title: null, content: "idea", updatedAt: "t" }]) as Record<string, unknown>[];
  assert.equal(thought.title, null);
  assert.equal(await keys.open("thought", thought.content as string), "idea");
  const [type] = await sealRows(keys, "types", [{ id: 1, name: "Work" }]) as Record<string, unknown>[];
  assert.equal(await keys.open("type", type.name as string), "Work");
  const [wish] = await sealRows(keys, "wishlist", [{ id: 2, title: "Run", notes: "", category: "Health", updatedAt: "t" }]) as Record<string, unknown>[];
  assert.equal(wish.notes, "");
  assert.ok(isEnvelope(wish.title) && isEnvelope(wish.category));
});

test("the journal is encrypted kind by kind, page by page, then finished", async () => {
  const keys = await vault();
  const pages: Record<string, { rows: object[]; after: string | null }[]> = {
    types: [{ rows: [{ id: 1, name: "Work" }], after: "1" }, { rows: [], after: null }],
    wishlist: [{ rows: [], after: null }],
    thoughts: [{ rows: [], after: null }],
    entries: [
      { rows: [{ date: "2024-01-01", content: "a", updatedAt: "t" }], after: "2024-01-01" },
      { rows: [{ date: "2024-01-02", content: "b", updatedAt: "t" }], after: "2024-01-02" },
      { rows: [], after: null }
    ],
    versions: [{ rows: [], after: null }]
  };
  const requests: string[] = [];
  const sent: { kind: string; rows: unknown[] }[] = [];
  let left = 3;
  const api = (async (path: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? "GET"} ${path}`);
    if (path.startsWith("/api/encryption/plain")) {
      const kind = new URL(path, "http://x").searchParams.get("kind")!;
      const page = pages[kind].shift()!;
      return { kind, ...page, left, total: 3 };
    }
    if (path === "/api/encryption/rows") {
      const body = JSON.parse(String(init?.body));
      sent.push(body);
      left -= body.rows.length;
      return { sealed: body.rows.length };
    }
    return null;
  }) as ApiClient;
  const progress: Progress[] = [];
  await encryptJournal(api, keys, (value) => progress.push(value));
  assert.deepEqual(sent.map((body) => [body.kind, body.rows.length]), [["types", 1], ["entries", 1], ["entries", 1]]);
  assert.ok(requests.includes("GET /api/encryption/plain?kind=entries&after=2024-01-01"));
  assert.equal(requests.at(-1), "POST /api/encryption/finish");
  assert.deepEqual(progress.at(-1), { done: 3, total: 3 });
});

test("a finish refused for rows left over starts another round", async () => {
  const keys = await vault();
  let finishes = 0;
  const api = (async (path: string) => {
    if (path.startsWith("/api/encryption/plain")) return { kind: "types", rows: [], after: null, left: 0, total: 0 };
    if (path === "/api/encryption/finish" && finishes++ === 0) throw Object.assign(new Error("left"), { code: "plain_rows_left" });
    return null;
  }) as ApiClient;
  await encryptJournal(api, keys, () => {});
  assert.equal(finishes, 2);
});
