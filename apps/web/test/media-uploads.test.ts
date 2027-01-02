import "./dom";
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import type { ApiClient } from "../lib/api";
import { importJournalKey, makeJournalKey } from "../lib/crypto";
import type { MediaItem, Prepared } from "../lib/media";
import { createMediaUploads, unconfirmedUpload, type SavedUpload } from "../lib/media-uploads";
import { createVault } from "../lib/vault";

type Post = { id: string; path: string; form: FormData; answer(): void; refuse(error: unknown): void };

let clear = () => {};
afterEach(() => clear());

const day = { date: "2026-12-09" };
const photo = (name: string): Prepared => ({ kind: "photo", file: new Blob([name]), thumb: new Blob([`thumb ${name}`]), meta: { type: "image/jpeg", caption: name } });
const refusal = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code });

async function until(done: () => boolean, what: string) {
  const deadline = Date.now() + 5_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function setup() {
  const vault = createVault(await importJournalKey(makeJournalKey()), 1);
  const posts: Post[] = [];
  const deleted: string[] = [];
  const stored = new Map<string, { item: MediaItem; thumb: Uint8Array }>();
  const store = async ({ id, form }: Post) => {
    const thumb = new Uint8Array(await (form.get("thumb") as Blob).arrayBuffer());
    const item: MediaItem = { id, kind: "photo", ...day, thoughtId: null, bytes: (form.get("file") as Blob).size, thumbBytes: thumb.length, meta: form.get("meta") as string, createdAt: "2026-12-09T10:00:00.000Z" };
    stored.set(id, { item, thumb });
    return item;
  };
  const session = { id: "1" };
  const api = ((path: string, init: RequestInit = {}): Promise<unknown> => {
    if (path === "/api/auth/me") return Promise.resolve({ ...session });
    if (init.method === "DELETE") { deleted.push(path.slice("/api/media/".length)); return Promise.resolve(null); }
    if (init.method !== "POST") return Promise.resolve({ items: [...stored.values()].map(({ item }) => item), used: 0, cap: 1 });
    return new Promise<MediaItem>((resolve, reject) => {
      const post: Post = { id: /id=([0-9a-f]{32})/.exec(path)![1], path, form: init.body as FormData, answer: () => void store(post).then(resolve), refuse: reject };
      posts.push(post);
    });
  }) as ApiClient;
  const uploads = createMediaUploads(async (path) => {
    const held = stored.get(/media\/([0-9a-f]{32})/.exec(path)![1]);
    if (!held?.thumb.length) throw new Error("gone");
    return held.thumb;
  });
  clear = uploads.clear;
  const saved: SavedUpload[] = [];
  uploads.watch((done) => { if (done) saved.push(done); });
  return { session, uploads, posts, deleted, stored, store, saved, account: { userId: "1", api, vault } };
}

const leaving = () => {
  const event = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

test("photos upload one at a time, in order, and count as saved only after the server answers", async () => {
  const { uploads, posts, saved, account } = await setup();
  uploads.add(account, day, photo("one"));
  uploads.add(account, { thoughtId: 4 }, photo("two"));
  assert.deepEqual(uploads.list().map(({ prepared, failure }) => [prepared.meta.caption, failure]), [["one", null], ["two", null]]);

  await until(() => posts.length === 1, "the first upload starts");
  await settle();
  assert.equal(posts.length, 1, "the second waits for the first");
  assert.match(posts[0].path, /date=2026-12-09$/);
  assert.equal(saved.length, 0);

  posts[0].answer();
  await until(() => posts.length === 2, "the second upload starts");
  assert.deepEqual(saved.map(({ upload, item }) => [upload.prepared.meta.caption, item.id]), [["one", posts[0].id]]);
  assert.match(posts[1].path, /thoughtId=4$/);
  posts[1].answer();
  await until(() => uploads.list().length === 0, "both are saved");
});

test("other work in the same line waits for the photo before it", async () => {
  const { uploads, posts, account } = await setup();
  uploads.add(account, day, photo("one"));
  let ran = false;
  const audio = uploads.inTurn(async () => { ran = true; });
  await until(() => posts.length === 1, "the upload starts");
  await settle();
  assert.equal(ran, false);
  posts[0].refuse(new TypeError("Failed to fetch"));
  await audio;
  assert.equal(ran, true);
});

test("a failed upload stays with its reason, the next one goes on, and a retry sends the same id", async () => {
  const { uploads, posts, saved, account } = await setup();
  uploads.add(account, day, photo("one"));
  uploads.add(account, day, photo("two"));
  await until(() => posts.length === 1, "the first upload starts");
  posts[0].refuse(new TypeError("Failed to fetch"));
  await until(() => posts.length === 2, "the second upload starts");
  assert.deepEqual(uploads.list().map(({ failure }) => failure), ["Can't reach Nowment.", null]);
  posts[1].refuse(refusal(413, "media_full", "Your photos and audio are full."));
  await until(() => uploads.list().every(({ failure }) => failure !== null), "both failed");
  assert.equal(uploads.list()[1].failure, "Your photos and audio are full.");

  uploads.retry(posts[0].id);
  assert.equal(uploads.list()[0].failure, null);
  await until(() => posts.length === 3, "the retry starts");
  assert.equal(posts[2].id, posts[0].id);
  posts[2].answer();
  await until(() => saved.length === 1, "the retry is saved");
  assert.equal(saved[0].upload.prepared.meta.caption, "one");
});

test("media_exists counts as saved only when this account's list holds the same upload and its thumbnail opens", async () => {
  const { uploads, posts, stored, store, saved, account } = await setup();
  uploads.add(account, day, photo("one"));
  await until(() => posts.length === 1, "the upload starts");
  const exists = refusal(409, "media_exists", "exists");
  const tryAgain = async () => {
    const count = posts.length;
    uploads.retry(posts[0].id);
    await until(() => posts.length === count + 1, "the retry starts");
    posts[count].refuse(exists);
    await until(() => saved.length === 1 || uploads.list()[0].failure !== null, "the retry settles");
  };

  posts[0].refuse(exists);
  await until(() => uploads.list()[0].failure !== null, "it fails");
  assert.equal(uploads.list()[0].failure, unconfirmedUpload, "an id with no row proves nothing");

  await store(posts[0]);
  const held = stored.get(posts[0].id)!;
  stored.set(posts[0].id, { ...held, thumb: new Uint8Array() });
  await tryAgain();
  assert.equal(uploads.list()[0].failure, unconfirmedUpload, "a row without its file is not saved");

  stored.set(posts[0].id, { ...held, item: { ...held.item, bytes: held.item.bytes + 1 } });
  await tryAgain();
  assert.equal(uploads.list()[0].failure, unconfirmedUpload, "another size is another upload");

  stored.set(posts[0].id, held);
  await tryAgain();
  assert.equal(saved[0].item.id, posts[0].id);
  assert.equal(stored.size, 1);
});

test("a lost session stops the line, so one answer sends the browser to sign-in once", async () => {
  const { uploads, posts, account } = await setup();
  uploads.add(account, day, photo("one"));
  uploads.add(account, day, photo("two"));
  await until(() => posts.length === 1, "the first upload starts");
  posts[0].refuse(refusal(401, "signed_out", "Sign in again."));
  await until(() => uploads.list().every(({ failure }) => failure === "Sign in again."), "both are marked");
  await settle();
  assert.equal(posts.length, 1);
});

test("a photo is never sent once another account is signed in", async () => {
  const { session, uploads, posts, account } = await setup();
  uploads.add(account, day, photo("one"));
  await until(() => posts.length === 1, "the upload starts");
  posts[0].refuse(new TypeError("Failed to fetch"));
  await until(() => uploads.list()[0].failure !== null, "it fails");
  session.id = "2";
  uploads.retry(posts[0].id);
  await until(() => uploads.list()[0].failure !== null, "the retry fails");
  assert.equal(uploads.list()[0].failure, "Your account changed. Reload to continue.");
  assert.equal(posts.length, 1);
});

test("leaving the page warns while a photo is unsaved, and previews are revoked when it is saved, discarded or cleared", async (t) => {
  const revoked: string[] = [];
  t.mock.method(URL, "revokeObjectURL", (url: string) => { revoked.push(url); });
  const { uploads, posts, deleted, account } = await setup();
  assert.equal(leaving(), false);
  uploads.add(account, day, photo("one"));
  uploads.add(account, day, photo("two"));
  uploads.add(account, day, photo("three"));
  const previews = uploads.list().map(({ preview }) => preview);
  assert.equal(leaving(), true);

  await until(() => posts.length === 1, "the first upload starts");
  posts[0].answer();
  await until(() => posts.length === 2, "the second upload starts");
  assert.deepEqual(revoked, previews.slice(0, 1));
  uploads.discard(posts[1].id);
  assert.equal(uploads.list().length, 2, "an upload under way is not dropped");
  posts[1].refuse(new TypeError("Failed to fetch"));
  await until(() => posts.length === 3, "the third upload starts");
  assert.equal(leaving(), true);
  uploads.discard(posts[1].id);
  assert.deepEqual(deleted, [posts[1].id], "a lost answer may have stored it, so the server is told too");
  assert.deepEqual(revoked, previews.slice(0, 2));

  uploads.clear();
  assert.deepEqual(revoked, previews);
  assert.equal(leaving(), false);
  posts[2].answer();
  await settle();
  assert.equal(uploads.list().length, 0);
});

test("a failed upload that turns up in the day's list is no longer unsaved", async () => {
  const { uploads, posts, account } = await setup();
  uploads.add(account, day, photo("one"));
  await until(() => posts.length === 1, "the upload starts");
  uploads.found(posts[0].id);
  assert.equal(uploads.list().length, 1, "an upload under way waits for its own answer");
  posts[0].refuse(new TypeError("Failed to fetch"));
  await until(() => uploads.list()[0].failure !== null, "it fails");
  uploads.found(posts[0].id);
  assert.equal(uploads.list().length, 0);
});
