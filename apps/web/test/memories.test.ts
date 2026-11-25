import assert from "node:assert/strict";
import test from "node:test";
import { appendMemoryPage, memoryDayLabel, memoryHref, memoryRequestPath, onThisDayLabel, onThisDayPath, yearsAgoLabel } from "../lib/memories";
import type { MemoryItem } from "../lib/types";

const journal = (date: string): MemoryItem => ({ kind: "journal", date, occurredOn: date, excerpt: "A day", wordCount: 2 });
const thought = (id: number, day: string): MemoryItem => ({ kind: "thought", id, occurredOn: day, createdAt: `${day}T12:00:00.000Z`, title: null, typeName: "Uncategorized", excerpt: "An idea" });

test("memory links use the journal date and thought ID", () => {
  assert.equal(memoryHref(journal("2026-09-07")), "/journal/2026-09-07");
  assert.equal(memoryHref(thought(5, "2026-09-07")), "/thoughts/5");
});

test("memory day labels use local noon for the calendar date", () => {
  assert.equal(memoryDayLabel("2026-09-07", "en-US"), "Monday, September 7, 2026");
});

test("the opaque cursor is URL-encoded without decoding", () => {
  assert.equal(memoryRequestPath("Asia/Taipei", "a+b/%"), "/api/memories?timeZone=Asia%2FTaipei&cursor=a%2Bb%2F%25");
  assert.equal(memoryRequestPath("UTC", null), "/api/memories?timeZone=UTC");
});

test("appended pages preserve server order and group contiguous days", () => {
  const first = [journal("2026-09-07"), thought(5, "2026-09-07"), journal("2026-09-06")];
  const next = [thought(4, "2026-09-06"), journal("2026-09-05"), thought(3, "2026-09-05")];
  const result = appendMemoryPage(first, next);
  assert.deepEqual(result.groups.map(({ day, items }) => [day, items.map((item) => item.kind === "journal" ? `journal:${item.date}` : `thought:${item.id}`)]), [
    ["2026-09-07", ["journal:2026-09-07", "thought:5"]],
    ["2026-09-06", ["journal:2026-09-06", "thought:4"]],
    ["2026-09-05", ["journal:2026-09-05", "thought:3"]]
  ]);
  assert.equal(result.firstNewDay, "2026-09-05");
  assert.deepEqual(result.firstNewFocus, { kind: "item", index: first.length });
  assert.deepEqual(result.items, [...first, ...next]);
});

test("a page that continues the current day has no new heading", () => {
  const result = appendMemoryPage([journal("2026-09-07")], [thought(5, "2026-09-07")]);
  assert.equal(result.firstNewDay, null);
  assert.deepEqual(result.firstNewFocus, { kind: "item", index: 1 });
  assert.deepEqual(result.groups[0].items, [journal("2026-09-07"), thought(5, "2026-09-07")]);
});

test("a new day begins focus at its heading and an empty page moves none", () => {
  assert.deepEqual(appendMemoryPage([journal("2026-09-07")], [journal("2026-09-06")]).firstNewFocus, { kind: "day", index: 1 });
  assert.equal(appendMemoryPage([journal("2026-09-07")], []).firstNewFocus, null);
});

test("yearsAgoLabel counts whole years, and days, weeks or months inside the first year", () => {
  assert.equal(yearsAgoLabel("2026-10-23", "2026-10-23"), "Today");
  assert.equal(yearsAgoLabel("2025-10-23", "2026-10-23"), "One year ago");
  assert.equal(yearsAgoLabel("2023-10-23", "2026-10-23"), "3 years ago");
  assert.equal(yearsAgoLabel("2025-10-24", "2026-10-23"), "11 months ago");
  assert.equal(yearsAgoLabel("2026-10-22", "2026-10-23"), "Yesterday");
  assert.equal(yearsAgoLabel("2026-10-17", "2026-10-23"), "6 days ago");
  assert.equal(yearsAgoLabel("2026-10-16", "2026-10-23"), "Last week");
  assert.equal(yearsAgoLabel("2026-10-02", "2026-10-23"), "3 weeks ago");
  assert.equal(yearsAgoLabel("2026-09-23", "2026-10-23"), "Last month");
  assert.equal(yearsAgoLabel("2026-03-01", "2026-10-23"), "7 months ago");
  assert.equal(yearsAgoLabel("2026-03-29", "2026-03-30"), "Yesterday");
  assert.equal(yearsAgoLabel("2024-02-29", "2026-02-28"), "One year ago");
});

test("on this day path and labels use the plain year difference", () => {
  assert.equal(onThisDayPath("2026-11-04", "Europe/London"), "/api/memories/on-this-day?date=2026-11-04&timeZone=Europe%2FLondon");
  assert.equal(onThisDayLabel("2024-02-29", "2027-02-28"), "3 years ago");
  assert.equal(onThisDayLabel("2025-11-04", "2026-11-04"), "One year ago");
});
