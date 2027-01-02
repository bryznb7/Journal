import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ShellContext, type NowmentContext } from "../components/app-shell";
import { MediaStrip } from "../components/media-strip";
import { importJournalKey, makeJournalKey } from "../lib/crypto";
import { sealPrepared, type MediaItem, type MediaMeta, type MediaOwner } from "../lib/media";
import { createVault, type Vault } from "../lib/vault";
import { button } from "./page";

const LOADING = "Loading the full photo…";
const FAILED = "Nowment couldn't load the full photo. Check your connection, then try again.";
const day: MediaOwner = { date: "2026-12-09" };

let root: Root;
let vault: Vault;
let items: MediaItem[];
let parts: Map<string, Uint8Array>;
let waiting: { id: string; signal?: AbortSignal | null; answer(response: Response): void; drop(): void }[];
let made: Map<string, Blob>;
let unlocked: Map<string, () => void>;
let revoked: string[];
const real = { fetch: globalThis.fetch, create: URL.createObjectURL, revoke: URL.revokeObjectURL };

beforeEach(async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const sealed = createVault(await importJournalKey(makeJournalKey()), 7);
  unlocked = new Map();
  vault = {
    ...sealed,
    async openFile(field, bytes, scope) {
      try { return await sealed.openFile(field, bytes, scope); } finally { if (field === "media") unlocked.get(scope!)?.(); }
    }
  };
  items = [];
  parts = new Map();
  waiting = [];
  made = new Map();
  revoked = [];
  Object.assign(window.HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; }
  });
  URL.createObjectURL = (blob) => {
    const url = `blob:nowment/${made.size + 1}`;
    made.set(url, blob as Blob);
    return url;
  };
  URL.revokeObjectURL = (url) => { revoked.push(url); };
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    const [id, thumb] = path.slice("/api/media/".length).split("/");
    if (thumb) return new Response(parts.get(`${id}/thumb`) as BodyInit);
    return new Promise<Response>((resolve, reject) => waiting.push({ id, signal: init?.signal, answer: resolve, drop: () => reject(new TypeError("Failed to fetch")) }));
  }) as typeof fetch;
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  globalThis.fetch = real.fetch;
  URL.createObjectURL = real.create;
  URL.revokeObjectURL = real.revoke;
});

const turn = () => new Promise((resolve) => setImmediate(resolve));
const settle = () => act(async () => { await turn(); });

async function keepPhoto(name: string, { thumb = true, meta = { type: "image/jpeg", width: 2048, height: 1536 } }: { thumb?: boolean; meta?: MediaMeta } = {}) {
  const id = String(items.length + 1).repeat(32);
  const form = await sealPrepared(vault, id, { kind: "photo", file: new Blob([`${name} full`]), thumb: thumb ? new Blob([`${name} thumb`]) : undefined, meta: { ...meta, caption: name } });
  for (const part of ["file", "thumb"]) if (form.has(part)) parts.set(`${id}/${part}`, new Uint8Array(await (form.get(part) as Blob).arrayBuffer()));
  items.push({ id, kind: "photo", date: "2026-12-09", thoughtId: null, bytes: 1, thumbBytes: thumb ? 1 : 0, meta: form.get("meta") as string, createdAt: "2026-12-09T10:00:00.000Z" });
}

async function showStrip(owner: MediaOwner = day) {
  const plainApi = async () => ({ items, used: 1, cap: 2 });
  await act(async () => root.render(createElement(ShellContext.Provider, { value: { plainApi, vault } as unknown as NowmentContext }, createElement(MediaStrip, { owner, subject: "this day", compact: true }))));
  while (document.body.textContent?.includes("Loading photos and audio…")) await settle();
}

const dialog = () => document.querySelector("dialog");
const pictureIn = (element: Element | null | undefined) => made.get(element?.querySelector("img")?.getAttribute("src") ?? "")?.text();
const fullPhotosMade = async () => (await Promise.all([...made.values()].map((blob) => blob.text()))).filter((text) => text.endsWith("full")).length;
const thumbButton = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="Open ${name}"]`)!;
const click = (element: HTMLElement) => act(async () => { element.click(); });
const close = () => click([...dialog()!.querySelectorAll("button")].find((item) => item.textContent === "Close")!);
const arrive = (request: (typeof waiting)[number]) => act(async () => {
  const opened = new Promise<void>((resolve) => unlocked.set(request.id, resolve));
  request.answer(new Response(parts.get(`${request.id}/file`) as BodyInit));
  await opened;
  await turn();
});

for (const owner of [day, { thoughtId: 4 }]) test(`a photo of a ${"date" in owner ? "day" : "thought"} opens with its thumbnail and turns into the full photo`, async () => {
  await keepPhoto("Beach");
  await showStrip(owner);
  await click(thumbButton("Beach"));
  assert.equal(dialog()?.open, true);
  assert.equal(dialog()?.getAttribute("aria-label"), "Beach");
  assert.equal(await pictureIn(dialog()), "Beach thumb");
  const described = document.getElementById(dialog()?.getAttribute("aria-describedby") ?? "");
  assert.equal(described?.textContent, LOADING);
  assert.equal(described?.getAttribute("role"), "status");
  const style = dialog()?.querySelector("img")?.getAttribute("style");
  assert.match(style ?? "", /--photo-width: 2048;.*--photo-height: 1536;/);

  await arrive(waiting[0]);
  assert.equal(await pictureIn(dialog()), "Beach full");
  assert.equal(described?.textContent, "");
  assert.equal(dialog()?.querySelector("img")?.getAttribute("style"), style);
  assert.equal(dialog()?.querySelector("img")?.alt, "Beach");
});

test("closing revokes the full photo and keeps the strip's thumbnail", async () => {
  await keepPhoto("Beach");
  await showStrip();
  const kept = thumbButton("Beach").querySelector("img")!.getAttribute("src")!;
  await click(thumbButton("Beach"));
  await close();
  assert.ok(dialog() === null);
  assert.deepEqual(revoked, []);

  await click(thumbButton("Beach"));
  await arrive(waiting[1]);
  const full = dialog()!.querySelector("img")!.getAttribute("src")!;
  await close();
  assert.deepEqual(revoked, [full]);
  assert.equal(thumbButton("Beach").querySelector("img")?.getAttribute("src"), kept);
});

test("a full photo that arrives late stays out of a closed viewer and of another photo's", async () => {
  await keepPhoto("Beach");
  await keepPhoto("Forest");
  await showStrip();
  await click(thumbButton("Beach"));
  await close();
  assert.equal(waiting[0].signal?.aborted, true);
  await arrive(waiting[0]);
  assert.ok(dialog() === null);

  for (let opening = 0; opening < 2; opening++) {
    await click(thumbButton("Beach"));
    await close();
  }
  await click(thumbButton("Forest"));
  await arrive(waiting[1]);
  assert.equal(await pictureIn(dialog()), "Forest thumb");
  waiting[2].drop();
  await settle();
  assert.ok(dialog()?.querySelector("[role=alert]") === null);
  await arrive(waiting[3]);
  assert.equal(await pictureIn(dialog()), "Forest full");
  assert.equal(await fullPhotosMade(), 1);
});

test("a failed full photo keeps the thumbnail, says so in the viewer and can be tried again", async () => {
  await keepPhoto("Beach");
  await showStrip();
  await click(thumbButton("Beach"));
  waiting[0].drop();
  await settle();
  assert.equal(await pictureIn(dialog()), "Beach thumb");
  assert.equal(dialog()?.querySelector("[role=alert]")?.textContent, FAILED);
  const again = button("Try again")!;
  again.focus();
  await click(again);
  assert.equal(document.activeElement?.textContent, "Close");
  assert.ok(dialog()?.querySelector("[role=alert]") === null);
  assert.equal(dialog()?.querySelector("[role=status]")?.textContent, LOADING);
  await arrive(waiting[1]);
  assert.equal(await pictureIn(dialog()), "Beach full");
  assert.ok(button("Try again") === undefined);
});

test("a photo that was deleted elsewhere says so", async () => {
  await keepPhoto("Beach");
  await showStrip();
  await click(thumbButton("Beach"));
  waiting[0].answer(new Response("", { status: 404 }));
  await settle();
  assert.equal(dialog()?.querySelector("[role=alert]")?.textContent, "This attachment was deleted.");
});

test("a photo without a thumbnail opens at once with its space kept and then shows the full photo", async () => {
  await keepPhoto("Beach", { thumb: false });
  await showStrip();
  await click(thumbButton("Beach"));
  assert.equal(dialog()?.open, true);
  assert.ok(dialog()?.querySelector("img") === null);
  assert.match(dialog()?.querySelector("div.sized")?.getAttribute("style") ?? "", /--photo-width: 2048;/);
  await arrive(waiting[0]);
  assert.equal(await pictureIn(dialog()), "Beach full");
  await close();
  assert.equal(revoked.length, 1);
});

test("a photo whose size is unknown opens without a fixed size", async () => {
  await keepPhoto("Beach", { meta: { type: "image/jpeg" } });
  await showStrip();
  await click(thumbButton("Beach"));
  assert.equal(await pictureIn(dialog()), "Beach thumb");
  assert.doesNotMatch(dialog()?.querySelector("img")?.getAttribute("style") ?? "", /--photo/);
  await arrive(waiting[0]);
  assert.equal(await pictureIn(dialog()), "Beach full");
});

test("leaving the page stops the full photo", async () => {
  await keepPhoto("Beach");
  await showStrip();
  await click(thumbButton("Beach"));
  await act(async () => root.render(null));
  assert.equal(waiting[0].signal?.aborted, true);
  await arrive(waiting[0]);
  assert.equal(await fullPhotosMade(), 0);
});
