import assert from "node:assert/strict";
import test from "node:test";
import { highlightRange, searchPaletteGroups, searchRequestPath, searchResultHref, searchSection, searchSnippet, thoughtLabel } from "../lib/search";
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
const hits: SearchResult = { journal: [{ date: "2026-09-02", content: "Walked to the Park today", createdAt: null, updatedAt: null }], thoughts: [thought], wishlist: [], more: { journal: false, thoughts: false, wishlist: false } };

test("entry dates read as long days, with the year only when it is not this year", () => {
  const recent = searchPaletteGroups("", null, ["2026-10-22", "2025-10-21"], ctx).filter((item) => item.group === "Recent entries");
  assert.deepEqual(recent.map((item) => item.title), ["Thursday 22 October", "Tuesday 21 October 2025"]);
  assert.equal(searchPaletteGroups("park", hits, [], ctx).find((item) => item.group === "Journal entries")?.title, "Wednesday 2 September");
});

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

test("highlightRange matches the earliest word of a multi-word query", () => {
  assert.deepEqual(highlightRange("Walking in the park", "park walk"), [0, 4]);
  assert.deepEqual(highlightRange("Walking in the park", "  PARK  "), [15, 19]);
  assert.deepEqual(highlightRange("a #b", "#"), [2, 3]);
  assert.equal(highlightRange("Walking", "park"), null);
});

const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ date: `2026-09-${String(index + 1).padStart(2, "0")}`, content: "park", createdAt: null, updatedAt: null }));
const journalOf = (items: ReturnType<typeof searchPaletteGroups>) => items.filter((item) => item.group === "Journal entries");

test("All mode keeps 5/4/3 caps and ends a group with a Show all item when more is set or the cap is hit", () => {
  const more = searchPaletteGroups("park", { ...hits, journal: rows(2), more: { journal: true, thoughts: false, wishlist: false } }, [], ctx);
  assert.equal(journalOf(more).length, 3);
  const last = journalOf(more).at(-1);
  assert.equal(last?.title, "Show all journal results");
  assert.equal(last?.action, "section");
  assert.equal(last?.filter, "journal");
  const capped = journalOf(searchPaletteGroups("park", { ...hits, journal: rows(7) }, [], ctx));
  assert.equal(capped.length, 6);
  assert.equal(capped.at(-1)?.title, "Show all journal results");
  assert.equal(journalOf(searchPaletteGroups("park", { ...hits, journal: rows(5) }, [], ctx)).length, 5);
});

test("section mode lists up to 50 rows of that group only", () => {
  const items = searchPaletteGroups("park", { ...hits, journal: rows(30).concat(rows(30).map((row) => ({ ...row, date: row.date.replace("-09-", "-10-") }))) }, [], { ...ctx, section: "journal" });
  assert.equal(journalOf(items).length, 50);
  assert.ok(!items.some((item) => item.group === "Thoughts" || item.group === "Wishlist" || item.action === "section"));
});

test("searchRequestPath sends q, section, then from and timeZone only with from and not for the wishlist", () => {
  const zone = "Europe/London";
  assert.equal(searchRequestPath("walk", { section: null, from: null, timeZone: zone }), "/api/search?q=walk");
  assert.equal(searchRequestPath("walk", { section: "thoughts", from: "2026-10-05", timeZone: zone }), "/api/search?q=walk&section=thoughts&from=2026-10-05&timeZone=Europe%2FLondon");
  assert.equal(searchRequestPath("walk", { section: "wishlist", from: "2026-10-05", timeZone: zone }), "/api/search?q=walk&section=wishlist");
  assert.equal(searchRequestPath("a b&c", { section: null, from: "2026-10-05", timeZone: zone }), "/api/search?q=a+b%26c&from=2026-10-05&timeZone=Europe%2FLondon");
});

test("searchRequestPath sends a leading hashtag as tag and the rest as q", () => {
  const f = { section: null, from: null, timeZone: "UTC" };
  assert.equal(searchRequestPath("#work", f), "/api/search?tag=work");
  assert.equal(searchRequestPath("#work standup", f), "/api/search?tag=work&q=standup");
  assert.equal(searchRequestPath("#wor", f), "/api/search?tag=wor");
});

test("a hashtag search ignores a chosen Wishlist section, which has no tags", () => {
  assert.equal(searchSection("#travel", "wishlist"), null);
  assert.equal(searchSection("#travel", "thoughts"), "thoughts");
  assert.equal(searchSection("travel", "wishlist"), "wishlist");
  assert.equal(searchRequestPath("#travel", { section: "wishlist", from: "2026-10-05", timeZone: "UTC" }), "/api/search?tag=travel&from=2026-10-05&timeZone=UTC");
});

const longEntry = "The morning began slowly with coffee on the balcony and a long look at the river before work. Later the train was late again, so I read a chapter of the novel and wrote a few lines about the walk to the market. In the evening we cooked together, talked about spring and the trip we keep putting off, and fell asleep early on the sofa.";

test("searchSnippet drops Markdown marks and keeps the words", () => {
  assert.equal(searchSnippet("The light was **soft and grey**, and _quiet_.\n\n- [x] book table", "soft"), "The light was soft and grey, and quiet. ☑ book table");
});

test("searchSnippet starts and ends on whole words", () => {
  const snippet = searchSnippet(longEntry, "market");
  assert.match(snippet, /^…\S/);
  assert.match(snippet, /\S…$/);
  const words = new Set(longEntry.split(" "));
  const inner = snippet.slice(1, -1).split(" ");
  for (const word of inner) assert.ok(words.has(word), word);
});

test("searchSnippet keeps the match near the start, where one line still shows it", () => {
  const snippet = searchSnippet(longEntry, "market");
  assert.ok(snippet.indexOf("market") <= 36, snippet);
  assert.ok(snippet.length <= 150, String(snippet.length));
  const mid = searchSnippet(longEntry, "arke");
  assert.match(mid, /market/);
  assert.ok(mid.indexOf("market") <= 36, mid);
});

test("searchSnippet without a match starts at the beginning", () => {
  assert.equal(searchSnippet("Short entry", "zzz"), "Short entry");
  assert.match(searchSnippet(longEntry, "zzz"), /^The morning began/);
});
