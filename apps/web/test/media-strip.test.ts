import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MediaStrip } from "../components/media-strip";
import type { ApiClient } from "../lib/api";
import { importJournalKey, makeJournalKey } from "../lib/crypto";
import { deviceUploadKey } from "../lib/device-key";
import { sealMedia, type MediaItem } from "../lib/media";
import { mediaUploads } from "../lib/media-uploads";
import { createVault, type Vault } from "../lib/vault";
import { fakeIndexedDb } from "./fake-indexed-db";
import { button, field, renderPage, setText } from "./page";

type Post = { id: string; path: string; signal?: AbortSignal | null; arrive(): MediaItem; answer(): void; refuse(error: unknown): void };

let root: Root;
let vault: Vault;
let posts: Post[];
let stored: MediaItem[];
let files: Map<string, Blob>;
let holdList: Promise<void> | null;
let made: string[];
let revoked: string[];
const real = { make: URL.createObjectURL, revoke: URL.revokeObjectURL, fetch: globalThis.fetch };

const plainApi = (async (path: string, init: RequestInit = {}): Promise<unknown> => {
  if (init.method === "DELETE") return null;
  if (path === "/api/auth/me") return { id: "1" };
  if (init.method !== "POST") {
    const items = stored.filter((item) => path.endsWith(item.date ?? `thoughtId=${item.thoughtId}`));
    await holdList;
    return { items, used: 0, cap: 1 };
  }
  return new Promise<MediaItem>((resolve, reject) => {
    const [, id, kind, date, thought] = /id=([0-9a-f]{32})&kind=(photo|audio)&(?:date=(.+)|thoughtId=(.+))/.exec(path)!;
    const form = init.body as FormData;
    const file = form.get("file") as Blob;
    const thumb = form.get("thumb") as Blob | null;
    const arrive = () => {
      const item: MediaItem = { id, kind: kind as MediaItem["kind"], date: date ?? null, thoughtId: thought ? Number(thought) : null, bytes: file.size, thumbBytes: thumb?.size ?? 0, meta: form.get("meta") as string, createdAt: "2026-12-09T10:00:00.000Z" };
      stored.push(item);
      files.set(`/api/media/${id}`, file);
      if (thumb) files.set(`/api/media/${id}/thumb`, thumb);
      return item;
    };
    if (init.signal?.aborted) reject(init.signal.reason);
    init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    posts.push({ id, path, signal: init.signal, refuse: reject, arrive, answer() { resolve(arrive()); } });
  });
}) as ApiClient;

beforeEach(async () => {
  files = new Map();
  globalThis.fetch = (async (path: string) => new Response(files.get(path), { status: files.has(path) ? 200 : 404 })) as typeof fetch;
  posts = [];
  stored = [];
  made = [];
  revoked = [];
  holdList = null;
  vault = createVault(await importJournalKey(makeJournalKey()), 1);
  URL.createObjectURL = () => { made.push(`blob:https://nowment.test/${made.length}`); return made.at(-1)!; };
  URL.revokeObjectURL = (url) => { revoked.push(url); };
  Object.assign(globalThis, { createImageBitmap: async () => ({ width: 40, height: 30, close() {} }) });
  Object.assign(window.HTMLCanvasElement.prototype, { getContext: () => ({ drawImage() {} }), toBlob: (done: (blob: Blob) => void) => done(new Blob(["jpeg"])) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => { root.unmount(); mediaUploads.clear(); });
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, "createImageBitmap");
  globalThis.fetch = real.fetch;
  Object.assign(URL, { createObjectURL: real.make, revokeObjectURL: real.revoke });
  for (const url of made) assert.equal(revoked.filter((candidate) => candidate === url).length, 1, `${url} is revoked once`);
});

async function until(done: () => boolean, what: string) {
  const deadline = Date.now() + 5_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}: ${document.body.textContent}`);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  }
}

const open = (owner: { date: string } | { thoughtId: number }, subject: string) =>
  renderPage(root, createElement(MediaStrip, { key: subject, owner, subject, compact: true }), { path: "/", today: "2026-12-09", api: plainApi, shell: { plainApi, vault } });
const text = () => document.body.textContent ?? "";
const announced = () => [...document.querySelectorAll("[role=status]")].map((item) => item.textContent).join("|");
const starting = (name: string) => [...document.querySelectorAll("button")].find((item) => item.textContent?.startsWith(name));
const openers = () => [...document.querySelectorAll("button[aria-label^='Open ']")].map((item) => item.getAttribute("aria-label"));
const press = async (target: HTMLButtonElement | undefined, name: string) => {
  assert.ok(target, `a button named ${name}`);
  await act(async () => target.click());
};

async function addPhoto(caption: string) {
  assert.equal(starting("Add photo or audio")?.disabled, false, "Add can be used");
  const input = document.querySelector<HTMLInputElement>("input[accept='image/*']")!;
  Object.defineProperty(input, "files", { value: [new Blob(["picture"])], configurable: true });
  await act(async () => { input.dispatchEvent(new window.Event("change", { bubbles: true })); });
  await until(() => text().includes("Caption (optional)"), "the caption step shows");
  await setText(field("Caption (optional)"), caption);
  await press([...document.querySelectorAll("button")].filter((item) => item.textContent === "Add photo").at(-1), "Add photo");
}

test("an added photo shows at once as not saved, the next can be added, and only the server's answer says saved", async () => {
  await open({ date: "2026-12-09" }, "9 December");
  await addPhoto("Beach");
  assert.ok(document.querySelector("img[alt='Beach']"), "the photo is in the strip");
  assert.match(text(), /Not saved yet/);
  assert.match(announced(), /Saving photo\. It is not saved yet\./);
  assert.deepEqual(openers(), []);

  await addPhoto("Harbour");
  assert.match(announced(), /Saving 2 photos\. They are not saved yet\./);
  await until(() => posts.length === 1, "the first upload starts");
  assert.doesNotMatch(text(), /are saved/);

  await act(async () => posts[0].answer());
  await until(() => openers().length === 1, "the first photo is saved");
  assert.match(announced(), /Saving photo\. It is not saved yet\./);
  await until(() => posts.length === 2, "the second upload starts");
  await act(async () => posts[1].answer());
  await until(() => openers().length === 2, "the second photo is saved");
  assert.deepEqual(openers(), ["Open Beach", "Open Harbour"]);
  assert.match(announced(), /All photos are saved\./);
  assert.doesNotMatch(text(), /[Nn]ot saved/);
});

test("an unsaved photo cannot be opened, and opens once it is saved", async () => {
  await open({ date: "2026-12-09" }, "9 December");
  await addPhoto("Beach");
  await until(() => posts.length === 1, "the upload starts");
  const tile = document.querySelector("img[alt='Beach']")!;
  assert.equal(tile.closest("button"), null);
  await act(async () => { tile.dispatchEvent(new window.MouseEvent("click", { bubbles: true })); });
  assert.equal(document.querySelector("dialog"), null);
  assert.equal(tile.closest("li")?.querySelectorAll("button").length, 0);

  await act(async () => posts[0].refuse(new TypeError("Failed to fetch")));
  await until(() => button("Discard Beach") !== undefined, "the upload fails");
  assert.deepEqual(openers(), []);
  await press(button("Try again saving Beach"), "Try again");
  await until(() => posts.length === 2, "the retry starts");
  await act(async () => posts[1].answer());
  await until(() => openers().length === 1, "the photo is saved");
  await press(document.querySelector<HTMLButtonElement>("button[aria-label='Open Beach']") ?? undefined, "Open Beach");
  await until(() => document.querySelector("dialog") !== null, "the viewer opens");
  await press(button("Close"), "Close");
});

test("a failed upload keeps the photo and its caption with Try again and Discard", async () => {
  await open({ thoughtId: 4 }, "this thought");
  await addPhoto("Beach");
  await until(() => posts.length === 1, "the upload starts");
  await act(async () => posts[0].refuse(Object.assign(new Error("That file is too large."), { status: 413, code: "media_too_large" })));
  await until(() => document.querySelector("[role=alert]") !== null, "the failure shows");
  assert.equal(document.querySelector("[role=alert]")?.textContent, "Not saved. That file is too large.");
  assert.ok(document.querySelector("img[alt='Beach']"));
  assert.match(text(), /Beach/);

  await press(starting("Try again"), "Try again");
  assert.equal(document.querySelector("[role=alert]"), null);
  await until(() => posts.length === 2, "the retry starts");
  assert.equal(posts[1].id, posts[0].id);
  await act(async () => posts[1].refuse(new TypeError("Failed to fetch")));
  await until(() => button("Discard Beach") !== undefined, "the failure shows again");
  await press(button("Discard Beach"), "Discard");
  assert.equal(document.querySelector("img[alt='Beach']"), null);

  await addPhoto("Harbour");
  await addPhoto("Field");
  await until(() => posts.length === 3, "the next upload starts");
  await act(async () => posts[2].answer());
  await until(() => posts.length === 4, "the last upload starts");
  await act(async () => posts[3].refuse(new TypeError("Failed to fetch")));
  await until(() => button("Discard Field") !== undefined, "the last one fails");
  await press(button("Discard Field"), "Discard");
  assert.doesNotMatch(announced(), /are saved/, "a discarded photo is not announced as saved");
});

test("an upload stays with its own day, and is there on the way back", async () => {
  await open({ date: "2026-12-09" }, "9 December");
  await addPhoto("Beach");
  await until(() => posts.length === 1, "the upload starts");

  await open({ date: "2026-12-10" }, "10 December");
  assert.equal(document.querySelector("img[alt='Beach']"), null);
  await open({ date: "2026-12-09" }, "9 December");
  assert.ok(document.querySelector("img[alt='Beach']"));
  assert.match(text(), /Not saved yet/);

  await open({ date: "2026-12-10" }, "10 December");
  await act(async () => posts[0].answer());
  await until(() => mediaUploads.list().length === 0, "the upload is saved");
  assert.deepEqual(openers(), []);
  await open({ date: "2026-12-09" }, "9 December");
  await until(() => openers().length === 1, "the day's list loads");
  assert.deepEqual(openers(), ["Open Beach"]);
});

test("a recording is sent at once while a photo upload hangs", async () => {
  let started = 0;
  class Recorder {
    static isTypeSupported = () => true;
    state = "recording";
    mimeType = "audio/webm";
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    start() { started++; }
    stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["voice"]) }); this.onstop?.(); }
  }
  Object.assign(globalThis, { MediaRecorder: Recorder });
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [] }) }, configurable: true });
  try {
    await open({ date: "2026-12-09" }, "9 December");
    await addPhoto("Beach");
    await until(() => posts.length === 1, "the photo upload starts");
    await press(button("Record audio"), "Record audio");
    assert.equal(started, 1);
    await press(button("Stop recording"), "Stop recording");
    await until(() => posts.length === 2, "the recording is sent while the photo hangs");
    assert.match(posts[1].path, /kind=audio/);
    await act(async () => posts[1].answer());
    await until(() => starting("Play recording") !== undefined, "the recording is saved");
    assert.match(text(), /Not saved yet/, "the photo is still on its way");
  } finally {
    for (const post of posts) post.refuse(new TypeError("Failed to fetch"));
    Reflect.deleteProperty(globalThis, "MediaRecorder");
    Reflect.deleteProperty(navigator, "mediaDevices");
  }
});

for (const order of ["before the failure", "between the failure and the tap", "after the tap"]) test(`a lost answer whose photo turns up in a list ${order} leaves one saved photo and nothing unsaved`, async () => {
  await open({ date: "2026-12-09" }, "9 December");
  await addPhoto("Beach");
  await until(() => posts.length === 1, "the upload starts");
  await act(async () => { posts[0].arrive(); });
  let release = () => {};
  holdList = new Promise((resolve) => { release = resolve; });
  await open({ date: "2026-12-10" }, "10 December");
  await open({ date: "2026-12-09" }, "9 December");
  const listed = async () => {
    await act(async () => release());
    await until(() => !text().includes("Loading photos and audio"), "the list loads");
  };
  const lost = async (post: Post) => { await act(async () => post.refuse(new TypeError("Failed to fetch"))); };

  if (order === "before the failure") {
    await listed();
    assert.deepEqual(openers(), ["Open Beach"]);
    await lost(posts[0]);
  } else {
    await lost(posts[0]);
    await until(() => button("Try again saving Beach") !== undefined, "the failure shows");
    assert.deepEqual(openers(), [], "not shown as saved without proof");
    if (order === "after the tap") {
      await press(button("Try again saving Beach"), "Try again");
      await until(() => posts.length === 2, "the retry is sent");
      assert.deepEqual(openers(), []);
    }
    await listed();
    if (order === "after the tap") {
      assert.equal(posts[1].signal?.aborted, true, "the retry stops, so it cannot store the photo again after a delete");
      await lost(posts[1]);
    }
  }

  await until(() => openers().length === 1, "the photo shows as saved");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.deepEqual(openers(), ["Open Beach"]);
  assert.equal(stored.length, 1);
  assert.deepEqual(mediaUploads.list(), [], "nothing is left in the line");
  assert.doesNotMatch(text(), /[Nn]ot saved/);
  const leaving = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  assert.equal(leaving.defaultPrevented, false, "leaving does not warn");
});

test("a photo saved while the day's list is still loading stays in the strip", async () => {
  let release = () => {};
  holdList = new Promise((resolve) => { release = resolve; });
  await open({ date: "2026-12-09" }, "9 December");
  await addPhoto("Beach");
  await until(() => posts.length === 1, "the upload starts");
  await act(async () => posts[0].answer());
  await until(() => openers().length === 1, "the photo is saved");
  await act(async () => release());
  await until(() => !text().includes("Loading photos and audio"), "the list loads");
  assert.deepEqual(openers(), ["Open Beach"]);
});

test("a photo resumed after the day's list already holds it counts as saved, and its upload is stopped", async () => {
  await open({ date: "2026-12-09" }, "9 December");
  await addPhoto("Beach");
  await until(() => posts.length === 1, "the upload starts");
  await act(async () => posts[0].answer());
  await until(() => openers().length === 1, "it is saved");
  const meta = { type: "image/jpeg", caption: "Beach" };
  const kept = { id: posts[0].id, owner: { date: "2026-12-09" }, sealed: await sealMedia(vault, posts[0].id, { kind: "photo", file: new Blob(["jpeg"]), thumb: new Blob(["jpeg"]), meta }) };
  const device = fakeIndexedDb({ "nowment-keys": [[deviceUploadKey(1, 1, posts[0].id), kept]] });
  const locks = { request: (_: string, work: () => Promise<unknown>) => work() };
  Object.assign(globalThis, { indexedDB: device.idb });
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  try {
    await act(async () => mediaUploads.resume({ userId: "1", api: plainApi, vault }));
    await until(() => Object.keys(device.entries("nowment-keys")).length === 0, "it leaves the device");
  } finally {
    Reflect.deleteProperty(globalThis, "indexedDB");
    Reflect.deleteProperty(navigator, "locks");
  }
  assert.ok(posts.length === 1 || posts[1].signal?.aborted, "nothing is sent that could store it again");
  assert.deepEqual(openers(), ["Open Beach"]);
  assert.doesNotMatch(text(), /[Nn]ot saved/);
});

test("an upload whose item is listed without its file stays as not saved, with its choices", async () => {
  await open({ date: "2026-12-09" }, "9 December");
  await addPhoto("Beach");
  await until(() => posts.length === 1, "the upload starts");
  posts[0].arrive();
  files.clear();
  await act(async () => { root.unmount(); });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await open({ date: "2026-12-09" }, "9 December");
  await until(() => openers().length === 1, "the list shows the item");
  await act(async () => posts[0].refuse(Object.assign(new Error("exists"), { status: 409, code: "media_exists" })));
  await until(() => button("Discard Beach") !== undefined, "it says it is not saved");
  assert.ok(button("Try again saving Beach"));
});
