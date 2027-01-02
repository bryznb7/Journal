import "./dom";
import assert from "node:assert/strict";
import test from "node:test";
import type { ApiClient } from "../lib/api";
import { importJournalKey, makeJournalKey } from "../lib/crypto";
import { prepareAudio, SEAL_OVERHEAD, type MediaItem } from "../lib/media";
import { createRecordings, recordingFileName, type SavedRecording } from "../lib/recordings";
import { createVault } from "../lib/vault";

const owner = { date: "2026-09-02" };
const clip = () => prepareAudio(new Blob(["synthetic sound"], { type: "audio/webm;codecs=opus" }), "", 2);
const idOf = (path: string) => new URL(path, "http://localhost").searchParams.get("id")!;
const itemFor = (id: string, bytes = 15 + SEAL_OVERHEAD): MediaItem => ({ id, kind: "audio", date: owner.date, thoughtId: null, bytes, thumbBytes: 0, meta: "", createdAt: "" });
const failure = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code });
const warns = () => {
  const event = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

async function setup(answer: (path: string, init: RequestInit | undefined, calls: string[]) => Promise<unknown>, { check = async () => {}, limit }: { check?: (userId: string) => Promise<void>; limit?: number } = {}) {
  const calls: string[] = [];
  const api = (async (path: string, init?: RequestInit) => { calls.push(path); return answer(path, init, calls); }) as ApiClient;
  const keeper = createRecordings(check, limit);
  const saved: SavedRecording[] = [];
  keeper.watch((entry) => { if (entry) saved.push(entry); });
  return { keeper, calls, saved, account: { userId: "7", api, vault: createVault(await importJournalKey(makeJournalKey()), 7) } };
}

test("a failed recording is kept, warns before the page closes, and the next try reuses its id", async () => {
  const { keeper, calls, saved, account } = await setup(async (path, _, all) => { if (all.length === 1) throw new TypeError("Failed to fetch"); return itemFor(idOf(path)); });
  assert.equal(warns(), false);
  const sending = keeper.add(account, owner, clip());
  assert.equal(keeper.list()[0].failure, null);
  assert.equal(warns(), true);
  await sending;
  assert.equal(keeper.list()[0].failure, "Can't reach Nowment.");
  assert.equal(warns(), true);
  await keeper.retry(keeper.list()[0].id);
  assert.deepEqual(keeper.list(), []);
  assert.equal(idOf(calls[0]), idOf(calls[1]));
  assert.equal(saved[0].item.id, idOf(calls[0]));
  assert.equal(warns(), false);
});

test("a recording the server already holds counts as saved only when the list shows it whole", async () => {
  for (const [bytes, left] of [[15 + SEAL_OVERHEAD, 0], [3, 1]]) {
    let id = "";
    const { keeper, account } = await setup(async (path) => {
      if (path.startsWith("/api/media?id=")) { id = idOf(path); throw failure(409, "media_exists", "That item was already added."); }
      return { items: [itemFor(id, bytes)], used: 0, cap: 0 };
    });
    await keeper.add(account, owner, clip());
    assert.equal(keeper.list().length, left);
    keeper.clear();
  }
});

test("another account signed in meanwhile stops the next try and keeps the recording", async () => {
  const { keeper, calls, account } = await setup(async () => { throw failure(500, "internal", "Something broke."); }, { check: async () => { throw new Error("Your account changed. Reload to continue."); } });
  await keeper.add(account, owner, clip());
  assert.equal(keeper.list()[0].failure, "Something broke.");
  await keeper.retry(keeper.list()[0].id);
  assert.equal(calls.length, 1);
  assert.equal(keeper.list()[0].failure, "Your account changed. Reload to continue.");
  keeper.clear();
});

test("a send with no answer ends, a second press does not send twice, and discard drops it", async () => {
  const keepAlive = setTimeout(() => {}, 5000);
  const { keeper, calls, account } = await setup((_, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason))), { limit: 20 });
  const sending = keeper.add(account, owner, clip());
  await keeper.retry(keeper.list()[0].id);
  await sending;
  clearTimeout(keepAlive);
  assert.equal(calls.length, 1);
  const [kept] = keeper.list();
  assert.equal(kept.failure, "Sending it took too long.");
  assert.equal(recordingFileName(kept), "recording-2026-09-02.webm");
  assert.equal(recordingFileName({ ...kept, owner: { thoughtId: 12 } }), "recording-thought-12.webm");
  keeper.discard(kept.id);
  assert.deepEqual(keeper.list(), []);
  assert.equal(warns(), false);
});
