import assert from "node:assert/strict";
import test, { before } from "node:test";
import { indexJournal, searchJournal, thoughtMatches, wishState, type SearchIndex } from "../lib/local-search";
import type { PlainBackup } from "../lib/snapshot";
import type { Thought } from "../lib/types";

const wish = (id: number, title: string, fields: Partial<PlainBackup["wishlistItems"][number]> = {}): PlainBackup["wishlistItems"][number] => ({
  id, title, notes: "", timeframe: "custom", category: "Travel", progress: 0, startsOn: "2026-01-01", endsOn: "2026-12-31",
  completedAt: null, droppedAt: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: `2026-01-0${id}T00:00:00Z`, ...fields
});

const journal: PlainBackup = {
  schemaVersion: 5, exportedAt: "2026-12-09T00:00:00Z", settings: { appearanceMode: "system", accentColor: "green", birthDate: null },
  dailyEntries: [
    { date: "2026-12-01", content: "A walk by the river with #family", createdAt: "2026-12-01T08:00:00Z", updatedAt: "2026-12-01T08:00:00Z", place: null },
    { date: "2026-12-02", content: "Rivers and rain. River river.", place: null, createdAt: "2026-12-02T08:00:00Z", updatedAt: "2026-12-02T08:00:00Z" },
    { date: "2025-06-01", content: "Old riverside note", place: null, createdAt: "2025-06-01T08:00:00Z", updatedAt: "2025-06-01T08:00:00Z" },
    { date: "2026-12-03", content: "Nothing to see #familyday", place: { lat: 51.4787, lon: -0.2956, accuracy: 40, label: "Kew Gardens" }, createdAt: "2026-12-03T08:00:00Z", updatedAt: "2026-12-03T08:00:00Z" }
  ],
  thoughtTypes: [{ id: 1, name: "Idea" }],
  thoughts: [
    { id: 1, typeId: 1, title: "Bridge", content: "Paint the river bridge", place: null, createdAt: "2026-12-01T23:30:00Z", updatedAt: "2026-12-01T23:30:00Z" },
    { id: 2, typeId: null, title: null, content: "Plain note #family", place: { lat: null, lon: null, accuracy: null, label: "Old library" }, createdAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-01T10:00:00Z" }
  ],
  wishlistItems: [wish(1, "River cruise"), wish(2, "Learn Go", { notes: "by the river", completedAt: "2026-02-01T00:00:00Z" })]
};

let index: SearchIndex;
before(async () => { index = await indexJournal(journal); });
const filters = { section: null, from: null, timeZone: "UTC", today: "2026-12-09" };

test("words match in any order by prefix, ranked by how often they appear", () => {
  const result = searchJournal(index, "riv", filters);
  assert.deepEqual(result.journal.map((entry) => entry.date), ["2026-12-02", "2026-12-01", "2025-06-01"]);
  assert.deepEqual(searchJournal(index, "river walk", filters).journal.map((entry) => entry.date), ["2026-12-01"]);
  assert.deepEqual(result.thoughts.map((thought) => [thought.id, thought.typeName]), [[1, "Idea"]]);
  assert.deepEqual(result.wishlist.map((item) => [item.title, item.state]), [["Learn Go", "complete"], ["River cruise", "active"]]);
});

test("a place name finds its day or thought", () => {
  assert.deepEqual(searchJournal(index, "kew", filters).journal.map((entry) => entry.date), ["2026-12-03"]);
  assert.deepEqual(searchJournal(index, "gardens kew", filters).journal.map((entry) => entry.date), ["2026-12-03"]);
  assert.deepEqual(searchJournal(index, "library", filters).thoughts.map((thought) => thought.id), [2]);
  assert.deepEqual(searchJournal(index, "#kew", filters).journal, []);
});

test("a tag matches the whole tag only and leaves the wishlist out", () => {
  const result = searchJournal(index, "#family", filters);
  assert.deepEqual(result.journal.map((entry) => entry.date), ["2026-12-01"]);
  assert.deepEqual(result.thoughts.map((thought) => thought.id), [2]);
  assert.deepEqual(result.wishlist, []);
  assert.deepEqual(searchJournal(index, "#family walk", filters).journal.map((entry) => entry.date), ["2026-12-01"]);
});

test("a date range bounds days by date and thoughts by their local day", () => {
  assert.deepEqual(searchJournal(index, "river", { ...filters, from: "2026-01-01" }).journal.map((entry) => entry.date), ["2026-12-02", "2026-12-01"]);
  assert.deepEqual(searchJournal(index, "bridge", { ...filters, from: "2026-12-02" }).thoughts, []);
  assert.deepEqual(searchJournal(index, "bridge", { ...filters, from: "2026-12-02", timeZone: "Asia/Taipei" }).thoughts.map((thought) => thought.id), [1]);
});

test("a section shows up to 50 of one group and says when there are more", async () => {
  const many: PlainBackup = { ...journal, dailyEntries: Array.from({ length: 60 }, (_, index) => ({ date: `2024-01-${String((index % 28) + 1).padStart(2, "0")}`, content: `oak ${index}`, place: null, createdAt: "2024-01-01T00:00:00Z", updatedAt: `2024-01-01T00:00:${String(index % 60).padStart(2, "0")}Z` })) };
  const indexed = await indexJournal(many);
  const all = searchJournal(indexed, "oak", filters);
  assert.equal(all.journal.length, 10);
  assert.equal(all.more.journal, true);
  const section = searchJournal(indexed, "oak", { ...filters, section: "journal" });
  assert.equal(section.journal.length, 50);
  assert.deepEqual(section.thoughts, []);
});

test("blank and overlong queries find nothing", () => {
  assert.deepEqual(searchJournal(index, "   ", filters).journal, []);
  assert.deepEqual(searchJournal(index, "x".repeat(201), filters).journal, []);
});

test("the thoughts list filter matches the title, text or type name", () => {
  const thought = (fields: Partial<Thought>): Thought => ({ id: 1, typeId: 1, typeName: "Idea", title: null, content: "", createdAt: "", updatedAt: "", ...fields });
  assert.equal(thoughtMatches(thought({ content: "Oak shelf" }), ""), true);
  assert.equal(thoughtMatches(thought({ content: "Oak shelf" }), "shelf oak"), true);
  assert.equal(thoughtMatches(thought({ title: "Garden" }), "gard"), true);
  assert.equal(thoughtMatches(thought({ content: "x" }), "idea"), true);
  assert.equal(thoughtMatches(thought({ typeId: null, typeName: "Uncategorized", content: "x" }), "uncat"), false);
});

test("a goal's state follows its dates and status", () => {
  const item = wish(1, "Goal");
  assert.equal(wishState({ ...item, startsOn: "2027-01-01" }, "2026-12-09"), "upcoming");
  assert.equal(wishState(item, "2026-12-09"), "active");
  assert.equal(wishState(item, "2027-01-01"), "overdue");
  assert.equal(wishState({ ...item, droppedAt: "2026-02-01T00:00:00Z" }, "2026-12-09"), "dropped");
});
