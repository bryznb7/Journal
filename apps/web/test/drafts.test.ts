import assert from "node:assert/strict";
import test from "node:test";
import { adoptSessionDraft, pendingDraftLinks, restoredDraftState, signOutDevice, userDraftKeys } from "../lib/drafts";

function memoryStorage(entries: Record<string, string> = {}) {
  const values = new Map(Object.entries(entries));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
}

const key = "daybook:7:journal:2026-11-05";

test("adoptSessionDraft copies, dedupes and never clobbers", () => {
  const empty = { from: memoryStorage({ [key]: "a" }), to: memoryStorage() };
  adoptSessionDraft(key, empty.from, empty.to);
  assert.equal(empty.to.getItem(key), "a");
  assert.equal(empty.from.getItem(key), null);

  const same = { from: memoryStorage({ [key]: "a" }), to: memoryStorage({ [key]: "a" }) };
  adoptSessionDraft(key, same.from, same.to);
  assert.equal(same.from.getItem(key), null);
  assert.equal(same.to.getItem(key), "a");

  const different = { from: memoryStorage({ [key]: "a" }), to: memoryStorage({ [key]: "b" }) };
  adoptSessionDraft(key, different.from, different.to);
  assert.equal(different.from.getItem(key), "a");
  assert.equal(different.to.getItem(key), "b");
});

const userKeys = [
  "daybook:7:journal:2026-11-05",
  "daybook:7:journal:2026-11-05:base",
  "daybook:7:thought:new",
  "daybook:7:thought:new:created"
];

test("userDraftKeys returns only this user's draft keys and siblings", () => {
  const storage = memoryStorage(Object.fromEntries([
    ...userKeys,
    "daybook:70:journal:2026-11-05",
    "daybook:7:journal-onboarding-dismissed",
    "daybook:7:prompt-shuffle",
    "daybook:theme",
    "daybook:sidebar-collapsed"
  ].map((k) => [k, "x"])));
  assert.deepEqual(userDraftKeys(storage, "7").sort(), [...userKeys].sort());
});

test("restoredDraftState resumes only on a matching base", () => {
  assert.equal(restoredDraftState("t1", "t1"), "resume");
  assert.equal(restoredDraftState("", null), "resume");
  assert.equal(restoredDraftState("t0", "t1"), "conflict");
  assert.equal(restoredDraftState(null, "t1"), "conflict");
});

test("pendingDraftLinks maps drafts to editor links", () => {
  assert.deepEqual(pendingDraftLinks([
    key, `${key}:base`, "daybook:7:thought:42", "daybook:7:thought:42:created", "daybook:7:thought:new", "daybook:7:thought:abc"
  ], "7", "2026-12-02"), [
    { href: "/journal/2026-11-05", label: "Journal, 5 November" },
    { href: "/thoughts/42", label: "Thought 42" },
    { href: "/thoughts/new", label: "New thought" }
  ]);
});

test("signOutDevice removes drafts only after a confirmed sign-out", async () => {
  const message = "Could not sign out. Check your connection and try again.";
  const seed = () => memoryStorage(Object.fromEntries([...userKeys, "daybook:theme", "daybook:8:journal:2026-11-05"].map((k) => [k, "x"])));
  const stub = (respond: () => Response): typeof fetch => (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), "/api/auth/sign-out");
    assert.equal(init?.method, "POST");
    return respond();
  }) as typeof fetch;

  for (const respond of [() => { throw new TypeError("offline"); }, () => new Response("{}", { status: 500 })]) {
    const storage = seed();
    await assert.rejects(signOutDevice(stub(respond), storage, "7"), { message });
    assert.equal(storage.length, 6);
  }
  for (const status of [200, 204, 401]) {
    const storage = seed();
    await signOutDevice(stub(() => new Response(status === 204 ? null : "{}", { status })), storage, "7");
    assert.deepEqual([...storage.values.keys()].sort(), ["daybook:8:journal:2026-11-05", "daybook:theme"]);
  }
});
