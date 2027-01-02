import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SearchPalette } from "../components/search-palette";
import type { SealedBackup } from "../lib/snapshot";
import type { Vault } from "../lib/vault";
import { renderPage, setText } from "./page";

const GOAL_NOTES = "Notes that only a search reads";

const backup: SealedBackup = {
  schemaVersion: 6, exportedAt: "", settings: { appearanceMode: "system", accentColor: "green", birthDate: null },
  dailyEntries: ["2026-12-01", "2026-12-02", "2026-12-03"].map((date) => ({ date, content: `Basil and mint on ${date}`, words: 5, excerpt: "", place: null, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T08:00:00Z` })),
  thoughtTypes: [], thoughts: [],
  wishlistItems: [{ id: 1, title: "Grow thyme", notes: GOAL_NOTES, timeframe: "custom", category: "Garden", progress: 0, startsOn: "2026-01-01", endsOn: "2026-12-31", completedAt: null, droppedAt: null, createdAt: "", updatedAt: "" }]
};

let root: Root;
let answer: SealedBackup;

beforeEach(async () => {
  answer = backup;
  window.Element.prototype.scrollIntoView = () => {};
  mock.method(globalThis, "fetch", async () => Response.json(answer));
  const vault = { userId: 1, open: async (_kind: string, text: string) => text } as unknown as Vault;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const palette = createElement(SearchPalette, { open: true, initialQuery: "", dark: false, onClose() {}, onToggleTheme() {} });
  await renderPage(root, palette, { path: "/dashboard", today: "2026-12-31", shell: { vault }, api: async () => [] });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  mock.restoreAll();
});

const input = () => document.querySelector<HTMLInputElement>("[role=combobox]")!;
const options = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];
const selected = () => options().findIndex((option) => option.getAttribute("aria-selected") === "true");

async function search(query: string) {
  await setText(input(), query);
  for (let tries = 0; tries < 100 && !options().some((option) => option.textContent?.includes("Basil and")); tries++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
}

async function readsOfTheJournal(work: () => Promise<void>): Promise<number> {
  const lower = mock.method(String.prototype, "toLowerCase");
  await work();
  const reads = lower.mock.calls.filter((call) => String(call.this) === GOAL_NOTES).length;
  lower.mock.restore();
  return reads;
}

test("moving through the results with the arrow keys or the mouse does not search again", async () => {
  await search("basi");
  assert.equal(options().length, 3);
  assert.equal(await readsOfTheJournal(() => setText(input(), "basil")), 1);
  assert.equal(await readsOfTheJournal(async () => {
    for (let press = 0; press < 2; press++) await act(async () => { input().dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    assert.equal(selected(), 2);
    await act(async () => { options()[1].dispatchEvent(new window.MouseEvent("mousemove", { bubbles: true })); });
    assert.equal(selected(), 1);
  }), 0);
});

test("a new query replaces the results, and an emptied one brings back the actions", async () => {
  await search("basil");
  await setText(input(), "2026-12-02");
  assert.deepEqual(options().map((option) => option.querySelector("small")?.textContent), ["Basil and mint on 2026-12-02"]);
  await setText(input(), "zzzz");
  assert.equal(document.querySelector("[role=status]")?.textContent, "No matches for “zzzz”.");
  await setText(input(), "");
  assert.equal(options()[0].textContent?.includes("Write today's entry"), true);
});

test("a changed journal is searched as soon as it arrives, with the query still in place", async () => {
  await search("basil");
  const added = { ...backup.dailyEntries[0], date: "2026-12-04", content: "Basil and thyme, written since" };
  answer = { ...backup, dailyEntries: [added, ...backup.dailyEntries.slice(1)] };
  await setText(input(), "");
  await setText(input(), "basil");
  const lines = () => options().map((option) => option.querySelector("small")?.textContent).sort();
  for (let tries = 0; tries < 100 && !lines().includes(added.content); tries++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  assert.deepEqual(lines(), ["Basil and mint on 2026-12-02", "Basil and mint on 2026-12-03", "Basil and thyme, written since"]);
});
