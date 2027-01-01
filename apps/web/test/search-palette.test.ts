import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SearchPalette } from "../components/search-palette";
import { ImportPane } from "../features/settings/import-pane";
import { SettingsPage } from "../features/settings/settings-page";
import { importJournalKey, makeJournalKey } from "../lib/crypto";
import { addDays } from "../lib/activity";
import { localDateString, longDay } from "../lib/dates";
import { forgetOpenedJournal, type SealedBackup } from "../lib/snapshot";
import type { Settings } from "../lib/types";
import { createVault, sealDay, type Vault } from "../lib/vault";
import { fakeIndexedDb } from "./fake-indexed-db";
import { button, renderPage, setText } from "./page";

const USER = 7;
const today = localDateString();
const daysAgo = (days: number) => addDays(today, -days);
const dayName = (days: number) => longDay(daysAgo(days), today);

type Day = [daysAgo: number, content: string, minute?: number];
type Answer = { etag: string; doc: SealedBackup } | "unchanged" | "failed";

let root: Root;
let key: CryptoKey;
let vault: Vault;
let device: ReturnType<typeof fakeIndexedDb>;
let downloads: { etag: string | null; answer(value: Answer): void }[];
let pushed: string[];
let statuses: string[];

async function backup(days: Day[], owner = vault): Promise<SealedBackup> {
  const at = (minute = 0) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
  return {
    schemaVersion: 6, exportedAt: at(), settings: {} as Settings, thoughtTypes: [], thoughts: [], wishlistItems: [],
    dailyEntries: await Promise.all(days.map(async ([days, content, minute]) => ({ date: daysAgo(days), place: null, createdAt: at(minute), updatedAt: at(minute), ...await sealDay(owner, daysAgo(days), content) })))
  };
}

const saved = (doc: unknown, etag = '"6-1"') => { device = fakeIndexedDb({ "nowment-keys": [[`snapshot:${USER}`, { etag, doc }]] }); provide("indexedDB", device.idb); };
const provide = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });

beforeEach(async () => {
  key = await importJournalKey(makeJournalKey());
  vault = createVault(key, USER);
  forgetOpenedJournal(USER);
  downloads = [];
  pushed = [];
  statuses = [];
  device = fakeIndexedDb();
  provide("indexedDB", device.idb);
  provide("HTMLElement", window.HTMLElement);
  Object.assign(window.Element.prototype, { scrollIntoView() {}, scrollTo() {} });
  provide("fetch", (path: string, init?: RequestInit) => {
    assert.equal(path, "/api/backup");
    return new Promise<Response>((resolve) => downloads.push({
      etag: new Headers(init?.headers).get("If-None-Match"),
      answer: (value) => resolve(value === "unchanged" ? new Response(null, { status: 304 })
        : value === "failed" ? new Response(JSON.stringify({ error: { code: "internal", message: "No luck" } }), { status: 500 })
          : new Response(JSON.stringify(value.doc), { headers: { ETag: value.etag } }))
    }));
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

async function showPalette(open = true) {
  const palette = createElement(SearchPalette, { open, initialQuery: "", dark: false, onClose() {}, onToggleTheme() {} });
  await renderPage(root, palette, { path: "/dashboard", today, api: async () => [], push: (href) => pushed.push(href), shell: { vault, todayWritten: null } });
}

const input = () => document.querySelector<HTMLInputElement>('[role="combobox"]')!;
const status = () => document.querySelector('[role="status"]')!.textContent;
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;
const titles = () => [...document.querySelectorAll('[role="option"] strong')].map((item) => item.textContent);
const highlighted = () => document.querySelector('[role="option"][aria-selected="true"] strong')?.textContent;
const announced = () => document.getElementById(input().getAttribute("aria-activedescendant") ?? "")?.querySelector("strong")?.textContent;

async function search(query: string) {
  await showPalette();
  new window.MutationObserver(() => { const text = status(); if (text !== statuses.at(-1)) statuses.push(text ?? ""); })
    .observe(document.querySelector('[role="status"]')!, { childList: true, characterData: true, subtree: true });
  await setText(input(), query);
  await settle();
}

async function press(name: string) {
  await act(async () => { input().dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
}

async function answer(value: Answer) {
  const download = downloads.shift();
  assert.ok(download, "a download is waiting for its answer");
  download.answer(value);
  await settle();
}

test("the first search shows the copy saved on the device at once and swaps in the fresh one", async () => {
  saved(await backup([[3, "Walked to the river"]]));
  await search("river");
  assert.deepEqual(titles(), [dayName(3)]);
  assert.deepEqual(downloads.map((download) => download.etag), ['"6-1"']);

  await answer({ etag: '"6-2"', doc: await backup([[3, "Walked to the river"], [1, "The river froze", 5]]) });
  assert.deepEqual(titles(), [dayName(1), dayName(3)]);
  assert.deepEqual(statuses, ["Searching…", ""]);
});

test("a saved copy without a match keeps searching until the fresh copy has the answer", async () => {
  saved(await backup([[3, "Walked to the hills"]]));
  await search("river");
  assert.equal(status(), "Searching…");
  await answer({ etag: '"6-2"', doc: await backup([[3, "Walked to the hills"], [1, "The river froze"]]) });
  assert.deepEqual(titles(), [dayName(1)]);
  assert.deepEqual(statuses, ["Searching…", ""]);
});

test("no matches is said once, and only when the fresh copy has none", async () => {
  saved(await backup([[3, "Walked to the river"]]));
  await search("river");
  assert.equal(status(), "");
  await answer({ etag: '"6-2"', doc: await backup([[3, "Walked to the hills"]]) });
  assert.deepEqual(titles(), []);
  assert.deepEqual(statuses, ["Searching…", "", "No matches for “river”."]);
});

test("a later search on the same page does not say no matches from the copy it still holds", async () => {
  await search("river");
  await answer({ etag: '"6-1"', doc: await backup([[3, "Walked to the hills"]]) });
  assert.equal(status(), "No matches for “river”.");
  await setText(input(), "");
  await setText(input(), "river");
  await settle();
  assert.equal(status(), "Searching…");
  await answer("unchanged");
  assert.equal(status(), "No matches for “river”.");
});

test("a saved copy this journal cannot use is ignored without a word", async () => {
  const other = createVault(key, USER + 1);
  const otherKey = createVault(await importJournalKey(makeJournalKey()), USER);
  const unusable: [string, unknown][] = [
    ["another account", await backup([[3, "Walked to the river"]], other)],
    ["another key", await backup([[3, "Walked to the river"]], otherKey)],
    ["another format", { ...await backup([[3, "Walked to the river"]]), schemaVersion: 7 }],
    ["a broken copy", { schemaVersion: 6 }],
    ["nothing", undefined]
  ];
  for (const [name, doc] of unusable) {
    saved(doc);
    await search("river");
    assert.deepEqual([titles(), status(), alertText()], [[], "Searching…", null], name);
    await answer({ etag: '"6-2"', doc: await backup([[1, "The river froze"]]) });
    assert.deepEqual([titles(), alertText()], [[dayName(1)], null], name);
    await act(async () => root.render(null));
    forgetOpenedJournal(USER);
  }
});

test("another account's journal never shows the results of the one before", async () => {
  await search("river");
  await answer({ etag: '"6-1"', doc: await backup([[3, "Walked to the river"]]) });
  assert.deepEqual(titles(), [dayName(3)]);
  vault = createVault(await importJournalKey(makeJournalKey()), USER + 1);
  await showPalette();
  await setText(input(), "river");
  await settle();
  assert.deepEqual([titles(), status()], [[], "Searching…"]);
});

test("a failed refresh keeps the results and offers Retry", async () => {
  saved(await backup([[3, "Walked to the river"]]));
  await search("river");
  await answer("failed");
  assert.deepEqual(titles(), [dayName(3)]);
  assert.match(alertText() ?? "", /^Search is unavailable\. Try again\./);

  await setText(input(), "glacier");
  assert.deepEqual([titles(), status()], [[], ""]);

  await act(async () => button("Retry")!.click());
  await settle();
  assert.deepEqual([alertText(), status()], [null, "Searching…"]);
  await answer({ etag: '"6-2"', doc: await backup([[1, "A glacier"]]) });
  assert.deepEqual([titles(), alertText()], [[dayName(1)], null]);
});

for (const [name, moves, chosen] of [["the first result", 0, 3], ["a result moved to with the keyboard", 1, 4]] as const) {
  test(`${name} stays highlighted when fresh results push it down, and Enter opens it`, async () => {
    saved(await backup([[3, "Walked to the river", 2], [4, "The river rose", 1]]));
    await search("river");
    for (let move = 0; move < moves; move++) await press("ArrowDown");
    assert.equal(highlighted(), dayName(chosen));

    await answer({ etag: '"6-2"', doc: await backup([[3, "Walked to the river", 2], [4, "The river rose", 1], [1, "The river froze", 5]]) });
    assert.deepEqual(titles(), [dayName(1), dayName(3), dayName(4)]);
    assert.deepEqual([highlighted(), announced()], [dayName(chosen), dayName(chosen)]);
    await press("Enter");
    assert.deepEqual(pushed, [`/journal/${daysAgo(chosen)}`]);
  });
}

test("a highlighted result that the fresh copy no longer has gives way to the first one, and typing starts at the top", async () => {
  saved(await backup([[3, "Walked to the river", 2], [4, "The river rose", 1]]));
  await search("river");
  await press("ArrowDown");
  await answer({ etag: '"6-2"', doc: await backup([[3, "Walked to the river", 2], [5, "A river boat", 1]]) });
  assert.equal(highlighted(), dayName(3));
  await press("ArrowDown");
  assert.equal(highlighted(), dayName(5));
  await setText(input(), "rive");
  assert.equal(highlighted(), dayName(3));
  await press("ArrowDown");
  await press("ArrowDown");
  await press("ArrowUp");
  assert.equal(highlighted(), dayName(3));
});

test("fresh results keep the highlighted one in view, and leave a list scrolled past it alone", async () => {
  const doc = await backup([[3, "Walked to the river"]]);
  const place = window.Element.prototype.getBoundingClientRect;
  try {
    for (const [top, followed] of [[10, 1], [-90, 0]]) {
      let scrolls = 0;
      window.Element.prototype.scrollIntoView = () => { scrolls++; };
      window.Element.prototype.getBoundingClientRect = function () { return (this.id === "palette-results" ? { top: 0, bottom: 300 } : { top, bottom: top + 40 }) as DOMRect; };
      saved(doc);
      await search("river");
      await answer({ etag: '"6-2"', doc: await backup([[3, "Walked to the river"], [1, "The river froze", 5]]) });
      assert.equal(highlighted(), dayName(3));
      assert.equal(scrolls, followed);
      await act(async () => root.render(null));
      forgetOpenedJournal(USER);
    }
  } finally { window.Element.prototype.getBoundingClientRect = place; }
});

test("an import compares with the fresh journal, never with the copy saved on the device", async () => {
  saved(await backup([[3, "Walked to the river"]]));
  const plainApi = (async () => ({ bytes: 0, used: 0, cap: 1e9 })) as unknown as Parameters<typeof renderPage>[2]["api"];
  await renderPage(root, createElement(ImportPane, { restoring: false }), { path: "/settings", today, api: plainApi, shell: { vault, plainApi } as never });
  const files = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(files, "files", { value: [new File(["Walked to the sea"], `${daysAgo(1)}.md`)] });
  await act(async () => { files.dispatchEvent(new window.Event("change", { bubbles: true })); });
  await settle();
  const written = () => document.body.textContent?.includes("Days you have already written (1)");
  assert.equal(button("Import 1 day"), undefined);
  assert.equal(written(), false);
  await answer({ etag: '"6-2"', doc: await backup([[3, "Walked to the river"], [1, "The river froze"]]) });
  assert.equal(written(), true);
});

test("a downloaded backup is the fresh journal, and fails when it cannot be read", async () => {
  saved(await backup([[3, "Walked to the river"]]));
  const files: Blob[] = [];
  Object.assign(URL, { createObjectURL: (file: Blob) => { files.push(file); return "blob:nowment"; }, revokeObjectURL() {} });
  window.HTMLAnchorElement.prototype.click = () => {};
  window.location.hash = "#backup";
  const writer = { isSuspended: () => false, isLocked: () => false, version: () => 0 };
  await renderPage(root, createElement(SettingsPage), { path: "/settings", today, api: async () => ({}), shell: { vault, account: { name: "Ada", email: "ada@example.com" }, settings: {}, settingsWriter: writer, acceptSettings() {}, plainApi: async () => ({}) } as never });
  const download = async () => { await act(async () => button("Download a backup")!.click()); await settle(); };
  await download();
  assert.equal(files.length, 0);
  await answer("failed");
  assert.equal(files.length, 0);
  assert.equal(alertText(), "No luck");
  await download();
  await answer({ etag: '"6-2"', doc: await backup([[1, "The river froze"]]) });
  assert.deepEqual(await Promise.all(files.map(async (file) => JSON.parse(await file.text()).dailyEntries.map((entry: { content: string }) => entry.content))), [["The river froze"]]);
});
