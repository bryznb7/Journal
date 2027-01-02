import assert from "node:assert/strict";
import test from "node:test";
import type { ApiClient } from "../lib/api";
import { DecryptError, importJournalKey, makeJournalKey } from "../lib/crypto";
import {
  extensionFor, fitWithin, formatBytes, formatDuration, mediaArchive, MediaError, mediaFileName, mediaMessages, newMediaId, openMedia, openMeta, ownerQuery,
  prepareAudio, recorderType, sealPrepared, uploadMedia, type MediaItem
} from "../lib/media";
import { createVault } from "../lib/vault";
import { listZip, zipReader } from "../lib/zip";
import { crc32, uniqueNames, zip } from "../lib/zip-writer";

async function vaultFor(userId = 7) {
  return createVault(await importJournalKey(makeJournalKey()), userId);
}

const bytes = (text: string) => new TextEncoder().encode(text);

test("media ids are 32 lowercase hex characters from 16 random bytes", () => {
  assert.match(newMediaId(), /^[0-9a-f]{32}$/);
  assert.equal(newMediaId((buffer) => buffer.fill(171)), "ab".repeat(16));
  assert.notEqual(newMediaId(), newMediaId());
});

test("owners, sizes and names are written the way the server and the zip expect", () => {
  assert.equal(ownerQuery({ date: "2026-12-09" }), "date=2026-12-09");
  assert.equal(ownerQuery({ thoughtId: 12 }), "thoughtId=12");
  assert.deepEqual(fitWithin(4000, 3000, 2048), { width: 2048, height: 1536 });
  assert.deepEqual(fitWithin(1000, 3000, 320), { width: 107, height: 320 });
  assert.deepEqual(fitWithin(300, 200, 2048), { width: 300, height: 200 });
  assert.equal(extensionFor("audio/webm;codecs=opus"), "webm");
  assert.equal(extensionFor("audio/mp4"), "m4a");
  assert.equal(extensionFor("image/jpeg"), "jpg");
  assert.equal(extensionFor("application/x-unknown"), "bin");
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(61.4), "1:01");
  assert.equal(formatDuration(600), "10:00");
  assert.equal(formatBytes(1024 ** 3), "1.0 GiB");
  assert.equal(formatBytes(5 * 1024 ** 2), "5.0 MiB");
  assert.equal(formatBytes(10), "1 KiB");
});

test("the recorder prefers Opus in WebM and falls back to AAC in MP4", () => {
  assert.equal(recorderType(() => true), "audio/webm;codecs=opus");
  assert.equal(recorderType((type) => type === "audio/mp4"), "audio/mp4");
  assert.equal(recorderType(() => false), null);
});

test("an audio file must be audio and at most 25 MiB once sealed", () => {
  assert.throws(() => prepareAudio(new Blob(["x"], { type: "image/png" }), "a.png"), (error: unknown) => error instanceof MediaError && error.message === mediaMessages.notAudio);
  assert.throws(() => prepareAudio(new Blob([new Uint8Array(25 * 1024 * 1024 - 27)], { type: "audio/mpeg" }), "big.mp3"), (error: unknown) => error instanceof MediaError && error.message === mediaMessages.tooLarge);
  const prepared = prepareAudio(new Blob([new Uint8Array(25 * 1024 * 1024 - 28)], { type: "audio/mpeg" }), "song.mp3", 61.27);
  assert.deepEqual(prepared.meta, { type: "audio/mpeg", name: "song.mp3", duration: 61.3 });
  assert.equal(prepared.kind, "audio");
  assert.equal(prepareAudio(new Blob(["x"], { type: "video/webm" }), "clip.webm").meta.type, "audio/webm");
  assert.equal(prepareAudio(new Blob(["x"], { type: "audio/webm;codecs=opus" }), "").meta.type, "audio/webm;codecs=opus");
  assert.throws(() => prepareAudio(new Blob(["x"], { type: "video/quicktime" }), "a.mov"), MediaError);
});

test("an upload seals the file, thumbnail and details to its id and owner", async () => {
  const vault = await vaultFor();
  const calls: { path: string; init?: RequestInit }[] = [];
  const api = (async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    return { id: "x" };
  }) as ApiClient;
  const id = "0123456789abcdef0123456789abcdef";
  await uploadMedia(api, vault, { date: "2026-12-09" }, { kind: "photo", file: new Blob([bytes("photo bytes")]), thumb: new Blob([bytes("thumb")]), meta: { type: "image/jpeg", width: 10, height: 5, caption: "Beach" } }, id);
  assert.equal(calls[0].path, `/api/media?id=${id}&kind=photo&date=2026-12-09`);
  assert.equal(calls[0].init?.method, "POST");
  const form = calls[0].init?.body as FormData;
  const meta = form.get("meta") as string;
  assert.ok(meta.startsWith("e1.") && !meta.includes("Beach"));
  const file = new Uint8Array(await (form.get("file") as Blob).arrayBuffer());
  const thumb = new Uint8Array(await (form.get("thumb") as Blob).arrayBuffer());
  assert.ok(!Buffer.from(file).includes("photo bytes"));
  const item: MediaItem = { id, kind: "photo", date: "2026-12-09", thoughtId: null, bytes: file.length, thumbBytes: thumb.length, meta, createdAt: "2026-12-09T10:00:00.000Z" };
  const opened = await openMeta(vault, item);
  assert.deepEqual(opened, { type: "image/jpeg", width: 10, height: 5, caption: "Beach" });
  const served = (path: string) => Promise.resolve(path.endsWith("/thumb") ? thumb : file);
  assert.equal(await (await openMedia(vault, item, opened, false, served)).text(), "photo bytes");
  const shownThumb = await openMedia(vault, item, opened, true, served);
  assert.equal(await shownThumb.text(), "thumb");
  assert.equal(shownThumb.type, "image/jpeg");
  await assert.rejects(openMedia(vault, { ...item, id: "f".repeat(32) }, opened, false, served), DecryptError);
  await assert.rejects(openMedia(await vaultFor(8), item, opened, false, served), DecryptError);
});

test("audio has no thumbnail part", async () => {
  const vault = await vaultFor();
  const form = await sealPrepared(vault, "a".repeat(32), prepareAudio(new Blob([bytes("ogg")], { type: "audio/ogg" }), "clip.ogg"));
  assert.deepEqual([...form.keys()], ["meta", "file"]);
});

test("the zip writer stores files that the import reader reads back", async () => {
  assert.equal(crc32(bytes("123456789")), 0xcbf43926);
  assert.deepEqual(uniqueNames(["a.jpg", "a.jpg", "b", "a.jpg", "b"]), ["a.jpg", "a (2).jpg", "b", "a (3).jpg", "b (2)"]);
  const archive = zip([{ name: "2026-12-09/01-photo.jpg", data: bytes("one"), modified: new Date(2026, 11, 9, 10, 30, 4) }, { name: "thoughts/4/01-audio.webm", data: bytes("") }, { name: "été.m4a", data: bytes("three") }]);
  assert.equal(archive.type, "application/zip");
  const items = await listZip(archive);
  assert.deepEqual(items.map((item) => [item.name, item.method, item.size]), [["2026-12-09/01-photo.jpg", 0, 3], ["thoughts/4/01-audio.webm", 0, 0], ["été.m4a", 0, 5]]);
  const readItem = zipReader(archive, items);
  const read = await Promise.all(items.map((item) => readItem(item, () => {})));
  assert.deepEqual(read.map((value) => new TextDecoder().decode(value)), ["one", "", "three"]);
});

test("the photos and audio archive is named by day or thought and leaves out what cannot be opened", async () => {
  const vault = await vaultFor();
  const items: MediaItem[] = [];
  const files = new Map<string, Uint8Array>();
  const add = async (id: string, owner: { date: string } | { thoughtId: number }, kind: "photo" | "audio", type: string, body: string) => {
    const form = await sealPrepared(vault, id, kind === "photo"
      ? { kind, file: new Blob([bytes(body)]), meta: { type } }
      : prepareAudio(new Blob([bytes(body)], { type }), ""));
    files.set(id, new Uint8Array(await (form.get("file") as Blob).arrayBuffer()));
    items.push({ id, kind, date: "date" in owner ? owner.date : null, thoughtId: "thoughtId" in owner ? owner.thoughtId : null, bytes: 1, thumbBytes: 0, meta: form.get("meta") as string, createdAt: "2026-12-09T10:00:00.000Z" });
  };
  await add("1".repeat(32), { date: "2026-12-09" }, "photo", "image/jpeg", "p1");
  await add("2".repeat(32), { date: "2026-12-09" }, "audio", "audio/webm", "a1");
  await add("3".repeat(32), { thoughtId: 4 }, "audio", "audio/mp4", "a2");
  items.push({ ...items[0], id: "4".repeat(32), meta: "e1.broken" });
  const api = (async (path: string) => {
    assert.equal(path, "/api/media");
    return { items, used: 4, cap: 1024 };
  }) as ApiClient;
  const steps: string[] = [];
  const result = await mediaArchive(api, vault, (done, total) => steps.push(`${done}/${total}`), (path) => Promise.resolve(files.get(path.slice("/api/media/".length)) ?? new Uint8Array()));
  assert.equal(result.count, 3);
  assert.equal(result.skipped, 1);
  assert.deepEqual(steps, ["0/4", "1/4", "2/4", "3/4", "4/4"]);
  const listed = await listZip(result.blob);
  assert.deepEqual(listed.map((item) => item.name), ["2026-12-09/01-photo.jpg", "2026-12-09/02-audio.webm", "thoughts/4/01-audio.m4a"]);
  assert.equal(mediaFileName(items[2], { type: "audio/mp4" }, 0), "thoughts/4/01-audio.m4a");
});
