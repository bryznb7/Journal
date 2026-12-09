import assert from "node:assert/strict";
import test from "node:test";
import { aad, DecryptError, importJournalKey, isEnvelope, makeJournalKey, open } from "../lib/crypto";
import type { ApiClient } from "../lib/api";
import { createSealedApi, createVault, sealDay, sealWish, UNCATEGORIZED } from "../lib/vault";
import type { MemoryItem, Thought, WishlistItem } from "../lib/types";

async function vaultFor(userId = 7) {
  const key = await importJournalKey(makeJournalKey());
  return { key, vault: createVault(key, userId) };
}

function recordingApi(answer: (path: string, init?: RequestInit) => unknown) {
  const calls: { path: string; init?: RequestInit }[] = [];
  const api = (async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    return answer(path, init);
  }) as ApiClient;
  return { api, calls };
}

test("a day is sealed with its excerpt and word count, bound to its date", async () => {
  const { key, vault } = await vaultFor();
  const sealed = await sealDay(vault, "2026-12-09", "  Walked   to the\npark. ");
  assert.equal(sealed.words, 4);
  assert.ok(isEnvelope(sealed.content) && isEnvelope(sealed.excerpt));
  assert.equal(await open(key, aad(7, "journal", "2026-12-09"), sealed.content), "  Walked   to the\npark. ");
  assert.equal(await open(key, aad(7, "journal-excerpt", "2026-12-09"), sealed.excerpt), "Walked to the park.");
  await assert.rejects(open(key, aad(7, "journal", "2026-12-10"), sealed.content), DecryptError);
  await assert.rejects(open(key, aad(8, "journal", "2026-12-09"), sealed.content), DecryptError);
});

test("the sealed client seals a journal save and opens the answer", async () => {
  const { key, vault } = await vaultFor();
  let sent: Record<string, unknown> = {};
  const { api } = recordingApi((_path, init) => {
    sent = JSON.parse(String(init?.body));
    return { date: "2026-12-09", content: sent.content, createdAt: null, updatedAt: null };
  });
  const sealedApi = createSealedApi(api, vault);
  const entry = await sealedApi<{ content: string }>("/api/journal/2026-12-09", { method: "PUT", body: JSON.stringify({ content: "one two", base: null, snapshot: true }) });
  assert.equal(entry.content, "one two");
  assert.equal(sent.words, 2);
  assert.equal(sent.base, null);
  assert.equal(sent.snapshot, true);
  assert.equal(await open(key, aad(7, "journal", "2026-12-09"), String(sent.content)), "one two");
});

test("the sealed client opens an empty day without decrypting", async () => {
  const { vault } = await vaultFor();
  const { api } = recordingApi(() => ({ date: "2026-12-09", content: "", createdAt: null, updatedAt: null }));
  assert.equal((await createSealedApi(api, vault)<{ content: string }>("/api/journal/2026-12-09")).content, "");
});

test("plain text where an envelope belongs is refused", async () => {
  const { vault } = await vaultFor();
  const { api } = recordingApi(() => ({ date: "2026-12-09", content: "planted text", createdAt: null, updatedAt: null }));
  await assert.rejects(createSealedApi(api, vault)("/api/journal/2026-12-09"), DecryptError);
});

test("thoughts are sealed without ids and opened in lists, with Uncategorized left as is", async () => {
  const { vault } = await vaultFor();
  let sent: Record<string, unknown> = {};
  const { api } = recordingApi((path, init) => {
    if (init?.body) sent = JSON.parse(String(init.body));
    const thought = { id: 3, typeId: null, typeName: UNCATEGORIZED, title: sent.title, content: sent.content, createdAt: "", updatedAt: "" };
    return path.startsWith("/api/thoughts?") ? [thought] : thought;
  });
  const sealedApi = createSealedApi(api, vault);
  const saved = await sealedApi<Thought>("/api/thoughts", { method: "POST", body: JSON.stringify({ typeId: null, title: "", content: "An idea worth keeping" }) });
  assert.equal(sent.title, null);
  assert.equal(sent.words, 4);
  assert.ok(isEnvelope(sent.excerpt));
  assert.deepEqual([saved.title, saved.content, saved.typeName], [null, "An idea worth keeping", UNCATEGORIZED]);
  const titled = await sealedApi<Thought>("/api/thoughts/3", { method: "PUT", body: JSON.stringify({ typeId: null, title: "Idea", content: "Keep it" }) });
  assert.equal(titled.title, "Idea");
  assert.equal(sent.words, 3);
  const listed = await sealedApi<Thought[]>("/api/thoughts?typeId=2");
  assert.equal(listed[0].content, "Keep it");
});

test("wishlist notes stay empty and other fields are sealed", async () => {
  const { vault } = await vaultFor();
  const sealed = await sealWish(vault, { title: "Run", notes: "", category: "Health", progress: 10 });
  assert.equal(sealed.notes, "");
  assert.equal(sealed.progress, 10);
  assert.ok(isEnvelope(sealed.title) && isEnvelope(sealed.category));
  const { api } = recordingApi(() => [{ ...sealed, id: 1 } as unknown as WishlistItem]);
  const [item] = await createSealedApi(api, vault)<WishlistItem[]>("/api/wishlist");
  assert.deepEqual([item.title, item.notes, item.category], ["Run", "", "Health"]);
});

test("memories open journal excerpts by date and thought excerpts, titles and types", async () => {
  const { vault } = await vaultFor();
  const items: MemoryItem[] = [
    { kind: "journal", date: "2025-12-09", occurredOn: "2025-12-09", excerpt: await vault.seal("journal-excerpt", "Last year", "2025-12-09"), wordCount: 2 },
    { kind: "thought", id: 4, occurredOn: "2025-12-09", createdAt: "", title: await vault.seal("thought-title", "T"), typeName: await vault.seal("type", "Idea"), excerpt: await vault.seal("thought-excerpt", "Body") }
  ];
  const { api } = recordingApi(() => ({ items }));
  const page = await createSealedApi(api, vault)<{ items: MemoryItem[] }>("/api/memories/on-this-day?date=2026-12-09");
  assert.equal(page.items[0].excerpt, "Last year");
  assert.deepEqual(page.items[1].kind === "thought" && [page.items[1].title, page.items[1].typeName, page.items[1].excerpt], ["T", "Idea", "Body"]);
});

test("routes the client does not know pass through untouched", async () => {
  const { vault } = await vaultFor();
  const { api, calls } = recordingApi(() => ({ ok: true }));
  const body = JSON.stringify({ appearanceMode: "dark" });
  assert.deepEqual(await createSealedApi(api, vault)("/api/settings", { method: "PUT", body }), { ok: true });
  assert.equal(calls[0].init?.body, body);
});
