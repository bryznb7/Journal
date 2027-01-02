import "./dom";
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import type { ApiClient } from "../lib/api";
import { importJournalKey, makeJournalKey } from "../lib/crypto";
import type { MediaItem, Prepared } from "../lib/media";
import { createMediaUploads, unconfirmedUpload, type SavedUpload } from "../lib/media-uploads";
import { deviceUploadKeys, forgetDeviceUploads } from "../lib/device-key";
import { createVault } from "../lib/vault";
import { fakeIndexedDb } from "./fake-indexed-db";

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

function fakeLocks() {
  const held = new Map<string, Promise<unknown>>();
  return { request: (name: string, work: () => Promise<unknown>) => {
    const done = (held.get(name) ?? Promise.resolve()).then(work);
    held.set(name, done.catch(() => {}));
    return done;
  } } as unknown as Pick<LockManager, "request">;
}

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
      if (init.signal?.aborted) reject(init.signal.reason);
      init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    });
  }) as ApiClient;
  const device = fakeIndexedDb();
  const opened: ReturnType<typeof createMediaUploads>[] = [];
  const open = (locks = fakeLocks()) => {
    opened.push(createMediaUploads(async (path) => {
      const held = stored.get(/media\/([0-9a-f]{32})/.exec(path)![1]);
      if (!held?.thumb.length) throw new Error("gone");
      return held.thumb;
    }, { locks, idb: device.idb }));
    return opened.at(-1)!;
  };
  const uploads = open();
  const kept = () => Object.entries(device.entries("nowment-keys"));
  clear = () => { for (const tab of opened) tab.clear(); };
  const saved: SavedUpload[] = [];
  uploads.watch((done) => { if (done) saved.push(done); });
  return { session, device, kept, open, uploads, posts, deleted, stored, store, saved, account: { userId: "1", api, vault } };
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

test("an upload that turns up in the day's list is saved, unless another size or kind has its id", async () => {
  const { uploads, posts, store, saved, account } = await setup();
  uploads.add(account, day, photo("one"));
  await until(() => posts.length === 1, "the upload starts");
  const item = await store(posts[0]);
  uploads.found({ ...item, bytes: item.bytes + 1 });
  uploads.found({ ...item, kind: "audio" });
  assert.equal(uploads.list().length, 1);
  uploads.found(item);
  assert.equal(uploads.list().length, 0);
  assert.deepEqual(saved.map((done) => done.item.id), [item.id]);
  posts[0].answer();
  await settle();
  assert.equal(saved.length, 1, "the late answer does not save it again");
});

const captions = (uploads: { list(): readonly { prepared: Prepared }[] }) => uploads.list().map(({ prepared }) => prepared.meta.caption);

test("photos waiting when the page dies are on the device, sealed, and the next page sends them once with the same ids", async () => {
  const { uploads, posts, kept, open, stored, account } = await setup();
  uploads.add(account, day, photo("Synthetic one"));
  uploads.add(account, { thoughtId: 4 }, photo("Synthetic two"));
  await until(() => posts.length === 1 && kept().length === 2, "both are kept and the first is under way");
  const bytes = kept().map(([key, value]) => key + JSON.stringify(value, (_, part) => part instanceof Uint8Array ? Buffer.from(part).toString("latin1") : part)).join();
  assert.doesNotMatch(bytes, /Synthetic|image/, "nothing in them can be read");

  const next = open();
  await next.resume(account);
  await until(() => posts.length === 2 && next.list().length === 2, "the next page sends the first and holds the second");
  assert.deepEqual(captions(next), ["Synthetic one", "Synthetic two"]);
  assert.deepEqual(next.list().map(({ owner }) => owner), [day, { thoughtId: 4 }]);
  assert.equal(await next.list()[0].prepared.file.text(), "Synthetic one");
  assert.equal(posts[1].id, posts[0].id);
  posts[1].answer();
  await until(() => posts.length === 3, "the next page sends the second");
  posts[2].answer();
  await until(() => next.list().length === 0 && kept().length === 0, "both are saved and leave the device");
  assert.equal(stored.size, 2);
});

test("a photo that arrived just before the page died is not stored again", async () => {
  const { uploads, posts, kept, open, store, stored, account } = await setup();
  uploads.add(account, day, photo("one"));
  await until(() => posts.length === 1 && kept().length === 1, "it is kept and under way");
  await store(posts[0]);
  const next = open();
  await next.resume(account);
  await until(() => posts.length === 2, "the next page sends it");
  posts[1].refuse(refusal(409, "media_exists", "exists"));
  await until(() => next.list().length === 0 && kept().length === 0, "it counts as saved");
  assert.equal(stored.size, 1);
});

test("a second tab leaves a photo to the tab that is sending it", async () => {
  const locks = fakeLocks();
  const { posts, kept, open, account } = await setup();
  const [first, second] = [open(locks), open(locks)];
  first.add(account, day, photo("one"));
  await until(() => posts.length === 1 && kept().length === 1, "the first tab sends it");
  await second.resume(account);
  await settle();
  assert.equal(second.list().length, 0);
  posts[0].answer();
  await until(() => kept().length === 0, "it is saved");
  await settle();
  assert.equal(second.list().length, 0);
  assert.equal(posts.length, 1);
});

test("discarding a photo or signing out takes it off the device, and another account's photos stay", async () => {
  const { uploads, posts, kept, open, device, account } = await setup();
  const other = open();
  other.add({ ...account, userId: "12" }, day, photo("other"));
  uploads.add(account, day, photo("one"));
  uploads.add(account, day, photo("two"));
  await until(() => posts.length === 1 && kept().length === 3, "all are kept");
  posts[0].refuse(new TypeError("Failed to fetch"));
  await until(() => uploads.list()[0].failure !== null, "the first fails");
  assert.equal(kept().length, 3, "a failed photo stays");
  uploads.discard(posts[0].id);
  await until(() => kept().length === 2, "a discarded photo leaves");
  await forgetDeviceUploads(1, device.idb);
  assert.deepEqual(await deviceUploadKeys(1, device.idb), []);
  assert.equal((await deviceUploadKeys(12, device.idb)).length, 1);
});

test("a lost session keeps the photos for the same account, and another account never sees them", async () => {
  const { uploads, posts, kept, open, account } = await setup();
  uploads.add(account, day, photo("one"));
  await until(() => posts.length === 1 && kept().length === 1, "it is under way");
  posts[0].refuse(refusal(401, "signed_out", "Sign in again."));
  await until(() => uploads.list()[0].failure !== null, "it fails");
  const stranger = open();
  await stranger.resume({ ...account, userId: "2" });
  const next = open();
  await next.resume(account);
  await until(() => posts.length === 2, "the next sign-in sends it");
  assert.equal(stranger.list().length, 0);
  assert.deepEqual(captions(next), ["one"]);
});

test("a photo sealed with another journal key stays closed and holds nothing up", async () => {
  const { uploads, posts, kept, open, account } = await setup();
  const otherKey = { ...account, vault: createVault(await importJournalKey(makeJournalKey()), 1) };
  uploads.add(otherKey, day, photo("one"));
  uploads.add(account, day, photo("two"));
  await until(() => kept().length === 2, "both are kept");
  const next = open();
  await next.resume(account);
  await until(() => next.list().length === 1, "the readable one is resumed");
  assert.deepEqual(captions(next), ["two"]);
  assert.equal(kept().length, 2);
  assert.equal(posts.length > 0, true);
});

test("a full or closed device store changes nothing about the upload", async () => {
  const { uploads, posts, kept, device, account } = await setup();
  device.broken.add("nowment-keys put");
  uploads.add(account, day, photo("one"));
  await until(() => posts.length === 1, "the upload starts");
  posts[0].answer();
  await until(() => uploads.list().length === 0, "it is saved");
  device.broken.add("nowment-keys open");
  uploads.add(account, day, photo("two"));
  await until(() => posts.length === 2, "the next upload starts");
  assert.equal(leaving(), true);
  posts[1].answer();
  await until(() => uploads.list().length === 0, "it is saved too");
  assert.equal(kept().length, 0);
});

test("an upload that hears nothing for 5.5 minutes fails and lets the next one go", async (t) => {
  const { uploads, posts, account } = await setup();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reach = async (done: () => boolean, what: string) => {
    const deadline = Date.now() + 5_000;
    while (!done()) {
      assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  uploads.add(account, day, photo("one"));
  uploads.add(account, day, photo("two"));
  await reach(() => posts.length === 1, "the upload starts");
  t.mock.timers.tick(5 * 60_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(uploads.list()[0].failure, null, "the API still reads at 5 minutes");
  t.mock.timers.tick(31_000);
  await reach(() => posts.length === 2, "the next upload starts");
  assert.deepEqual(uploads.list().map(({ failure }) => failure), ["Can't reach Nowment.", null]);
});
