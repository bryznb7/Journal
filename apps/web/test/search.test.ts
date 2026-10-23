import assert from "node:assert/strict";
import test from "node:test";
import { highlightRange, searchPaletteGroups, searchResultHref, thoughtLabel } from "../lib/search";
import type { SearchResult, Thought } from "../lib/types";

test("thoughtLabel prefers a nonempty title, then first content line, then fallback", () => {
  assert.equal(thoughtLabel({ title: "  A title  ", content: "Body" }), "A title");
  assert.equal(thoughtLabel({ title: "  ", content: "\n  First line  \nSecond line" }), "First line");
  assert.equal(thoughtLabel({ title: null, content: "\n  \n" }), "Untitled thought");
});

test("searchResultHref links each search group to its route", () => {
  assert.equal(searchResultHref("journal", { date: "2026-09-07" }), "/journal/2026-09-07");
  assert.equal(searchResultHref("thoughts", { id: 7 }), "/thoughts/7");
  assert.equal(searchResultHref("wishlist", { id: 9 }), "/wishlist?item=9");
});

const ctx = { todayWritten: false, dark: false, today: "2026-10-23" };
const thought = { id: 7, typeId: null, typeName: "Note", title: "Park plan", content: "Go to the park", createdAt: "", updatedAt: "" } as Thought;
const hits: SearchResult = { journal: [{ date: "2026-09-02", content: "Walked to the Park today", createdAt: null, updatedAt: null }], thoughts: [thought], wishlist: [] };

test("empty query lists actions, at most three recent entries, then sections", () => {
  const items = searchPaletteGroups("", null, ["2026-10-22", "2026-10-21", "2026-10-20", "2026-10-19"], ctx);
  const order = items.map((item) => item.group).filter((group, index, all) => group !== all[index - 1]);
  assert.deepEqual(order, ["Actions", "Recent entries", "Go to"]);
  assert.equal(items.filter((item) => item.group === "Recent entries").length, 3);
  assert.equal(items[0].title, "Write today's entry");
  assert.equal(items[0].href, "/journal/2026-10-23");
  assert.equal(items.find((item) => item.action === "theme")?.title, "Switch to dark mode");
  assert.deepEqual(items.filter((item) => item.group === "Go to").map((item) => item.title), ["Home", "Journal", "Memories", "Thoughts", "Wishlist"]);
});

test("action titles follow today's entry and the current theme", () => {
  const items = searchPaletteGroups("", null, [], { ...ctx, todayWritten: true, dark: true });
  assert.equal(items[0].title, "Keep writing today's entry");
  assert.equal(items.find((item) => item.action === "theme")?.title, "Switch to light mode");
});

test("a query lists matches first with their routes, then matching actions and sections", () => {
  const items = searchPaletteGroups("park", hits, ["2026-10-22"], ctx);
  assert.equal(items[0].group, "Journal entries");
  assert.equal(items[0].href, searchResultHref("journal", { date: "2026-09-02" }));
  assert.match(items[0].detail ?? "", /Park/);
  assert.equal(items[1].group, "Thoughts");
  assert.equal(items[1].href, "/thoughts/7");
  assert.ok(!items.some((item) => item.group === "Recent entries"));
  const titles = searchPaletteGroups("thought", null, [], ctx).map((item) => item.title);
  assert.deepEqual(titles, ["Capture a thought", "Thoughts"]);
});

test("highlightRange finds the first case-insensitive match", () => {
  assert.deepEqual(highlightRange("Walked to the Park", "park"), [14, 18]);
  assert.equal(highlightRange("x", "y"), null);
  assert.equal(highlightRange("x", " "), null);
});
