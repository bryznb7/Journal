import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import type { ApiClient } from "../lib/api";
import { createKeptReads, KEPT_CHARACTERS, keptDay } from "../lib/kept-reads";

const day = "/api/journal/2026-09-02";
const entry = (content: string) => ({ date: "2026-09-02", content, createdAt: null, updatedAt: null });

function setup(answer: (path: string, init?: RequestInit) => Promise<unknown> = async (path) => ({ path }), limit?: number) {
  const state = { allowed: true };
  const reads = createKeptReads({ allowed: () => state.allowed, limit });
  const plain = reads.watchWrites(answer as ApiClient);
  return { state, reads, plain, api: reads.keepAnswers(plain) };
}

const held = () => {
  let finish!: (value: unknown) => void;
  let fail!: (cause: Error) => void;
  const answer = new Promise<unknown>((resolve, reject) => { finish = resolve; fail = reject; });
  return { answer, finish, fail };
};

test("the last answer to a read is kept, and a later one replaces it", async () => {
  let text = "one";
  const { reads, api } = setup(async () => entry(text));
  assert.equal(reads.peek(day), undefined);
  await api(day);
  assert.deepEqual(reads.peek(day), entry("one"));
  text = "two";
  await api(day);
  assert.deepEqual(reads.peek(day), entry("two"));
});

test("a read made outside the kept pages is not kept", async () => {
  const { reads, plain } = setup();
  await plain("/api/thoughts");
  assert.equal(reads.peek("/api/thoughts"), undefined);
});

const kinds: [string, string][] = [
  ["PUT", "/api/journal/2026-09-02/place"], ["DELETE", "/api/journal/versions/2026-09-02"],
  ["POST", "/api/thoughts"], ["PUT", "/api/thoughts/1"], ["DELETE", "/api/thoughts/1"], ["PUT", "/api/thoughts/1/place"],
  ["POST", "/api/thought-types"], ["PUT", "/api/thought-types/1"], ["DELETE", "/api/thought-types/1"],
  ["POST", "/api/wishlist"], ["PUT", "/api/wishlist/1"], ["DELETE", "/api/wishlist/1"],
  ["POST", "/api/media?id=1"], ["DELETE", "/api/media/1"], ["PUT", "/api/settings"], ["POST", "/api/restore"],
  ["POST", "/api/import"], ["PUT", "/api/encryption/rows"], ["POST", "/api/encryption/finish"]
];
for (const [method, path] of kinds) {
  test(`${method} ${path} drops every kept read when it starts, and again when it ends, also in failure`, async () => {
    for (const works of [true, false]) {
      let write = held();
      const { reads, plain, api } = setup(async (_, init) => init?.method ? write.answer : entry("old"));
      await api(day);
      assert.ok(reads.peek(day));
      const sent = plain(path, { method }).catch(() => {});
      assert.equal(reads.peek(day), undefined, "while it is open");
      await api(day);
      if (works) write.finish(null);
      else write.fail(new Error("lost answer"));
      await sent;
      assert.equal(reads.peek(day), undefined, "after it ended");
      assert.equal(reads.size(), 0);
      await api(day);
      assert.ok(reads.peek(day), "a read after it is kept again");
      write = held();
    }
  });
}

test("a read that overlaps a write is not kept, whichever ends first", async () => {
  for (const readEndsFirst of [true, false]) {
    const read = held();
    const write = held();
    const { reads, plain, api } = setup((_, init) => init?.method ? write.answer : read.answer);
    const reading = api(day);
    const writing = plain("/api/wishlist/1", { method: "PUT" });
    if (readEndsFirst) { read.finish(entry("old")); await reading; write.finish(null); await writing; }
    else { write.finish(null); await writing; read.finish(entry("old")); await reading; }
    assert.equal(reads.peek(day), undefined);
  }
});

test("saving a day keeps the saved text and drops everything else", async () => {
  const { reads, api } = setup(async (path, init) => path === day ? entry(init?.method ? "new" : "old") : { path });
  await api(day);
  await api("/api/dashboard?month=2026-09");
  await api(day, { method: "PUT" });
  assert.deepEqual(reads.peek(day), entry("new"));
  assert.equal(reads.peek("/api/dashboard?month=2026-09"), undefined);
});

test("a saved day is not kept when another write overlapped it or it failed", async () => {
  const save = held();
  const { reads, plain, api } = setup(async (path, init) => init?.method && path === day ? save.answer : null);
  const saving = api(day, { method: "PUT" });
  await plain(`${day}/place`, { method: "PUT" });
  save.finish(entry("new"));
  await saving;
  assert.equal(reads.peek(day), undefined);
  const failing = setup(async () => { throw new Error("no"); });
  await assert.rejects(failing.api(day, { method: "PUT" }));
  assert.equal(failing.reads.peek(day), undefined);
});

test("nothing kept is shown while it is not allowed, and a closed store never keeps again", async () => {
  const { state, reads, api } = setup();
  await api(day);
  state.allowed = false;
  assert.equal(reads.peek(day), undefined);
  state.allowed = true;
  assert.ok(reads.peek(day));
  const late = held();
  const closing = setup(() => late.answer);
  const reading = closing.api(day);
  closing.reads.close();
  late.finish(entry("late"));
  await reading;
  assert.equal(closing.reads.peek(day), undefined);
  reads.close();
  assert.equal(reads.size(), 0);
  await api(day);
  assert.equal(reads.size(), 0);
});

test("the store stays under its limit by dropping the oldest answers, and skips one that is too large", async () => {
  const { reads, api } = setup(async (path) => path === "/big" ? "x".repeat(101) : "x".repeat(38), 100);
  await api("/1");
  await api("/2");
  await api("/1");
  await api("/3");
  assert.ok(reads.size() <= 100);
  assert.equal(reads.peek("/2"), undefined);
  assert.ok(reads.peek("/1") && reads.peek("/3"));
  await api("/big");
  assert.equal(reads.peek("/big"), undefined);
  assert.ok(reads.peek("/3"));
  assert.equal(KEPT_CHARACTERS, 2_000_000);
});

test("a blank today is shown from before only when the account is known to have entries", () => {
  const peek = (values: Record<string, unknown>) => <T>(path: string) => values[path] as T | undefined;
  assert.equal(keptDay(peek({}), "2026-09-02", true), undefined);
  assert.equal(keptDay(peek({ [day]: entry("") }), "2026-09-02", true), undefined);
  assert.equal(keptDay(peek({ [day]: entry(""), "/api/journal/status": { hasEntries: false } }), "2026-09-02", true), undefined);
  assert.ok(keptDay(peek({ [day]: entry(""), "/api/journal/status": { hasEntries: true } }), "2026-09-02", true));
  assert.ok(keptDay(peek({ [day]: entry("words") }), "2026-09-02", true));
  assert.ok(keptDay(peek({ [day]: entry("") }), "2026-09-02", false));
});

test("only Home and the journal day keep reads, and the kept store touches no storage", () => {
  const root = new URL("../", import.meta.url);
  const users = ["features", "components"].flatMap((folder) => readdirSync(new URL(folder, root), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".tsx") && /kept\.(api|peek)|\{ api \} = kept/.test(readFileSync(new URL(`${folder}/${name}`, root), "utf8")))
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`));
  assert.deepEqual(users.sort(), ["features/dashboard/dashboard-page.tsx", "features/journal/day-editor.tsx", "features/journal/journal-page.tsx"]);
  assert.doesNotMatch(readFileSync(new URL("lib/kept-reads.ts", root), "utf8"), /localStorage|sessionStorage|indexedDB|caches|console/);
});
