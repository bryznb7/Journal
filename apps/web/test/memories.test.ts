import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoriesView, type MemoriesModel } from "../features/memories/memories-view";
import { appendMemoryPage, dayOfYear, isPickableDate, memoriesHref, memoryDateParam, memoryHref, memoryRequestPath, otherDaysBefore, memoryYearParam, memoryYears, memoryYearSummary, onThisDayPath, shiftDate, unwrittenLabel, unwrittenYears, yearsAgoLabel } from "../lib/memories";
import type { MemoryItem } from "../lib/types";

const journal = (date: string): MemoryItem => ({ kind: "journal", date, occurredOn: date, excerpt: "A day", wordCount: 2 });
const thought = (id: number, day: string): MemoryItem => ({ kind: "thought", id, occurredOn: day, createdAt: `${day}T12:00:00.000Z`, title: null, typeName: "Uncategorized", excerpt: "An idea" });

test("memory links use the journal date and thought ID", () => {
  assert.equal(memoryHref(journal("2026-09-07")), "/journal/2026-09-07");
  assert.equal(memoryHref(thought(5, "2026-09-07")), "/thoughts/5");
});

test("the opaque cursor is URL-encoded without decoding", () => {
  assert.equal(memoryRequestPath("Asia/Taipei", "a+b/%"), "/api/memories?timeZone=Asia%2FTaipei&cursor=a%2Bb%2F%25");
  assert.equal(memoryRequestPath("UTC", null), "/api/memories?timeZone=UTC");
});

test("other days start a week before today, and later pages follow the cursor only", () => {
  assert.equal(otherDaysBefore("2026-12-08"), "2026-12-02");
  assert.equal(otherDaysBefore("2027-01-03"), "2026-12-28");
  assert.equal(memoryRequestPath("UTC", null, "2026-12-02"), "/api/memories?timeZone=UTC&before=2026-12-02");
  assert.equal(memoryRequestPath("UTC", "next", "2026-12-02"), "/api/memories?timeZone=UTC&cursor=next");
  assert.equal(yearsAgoLabel(shiftDate(otherDaysBefore("2026-12-08"), -1), "2026-12-08"), "Last week");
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
  assert.deepEqual(result.firstNewFocus, { kind: "item", index: first.length });
  assert.deepEqual(result.items, [...first, ...next]);
});

test("a page that continues the current day has no new heading", () => {
  const result = appendMemoryPage([journal("2026-09-07")], [thought(5, "2026-09-07")]);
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

test("on this day path carries the date and time zone", () => {
  assert.equal(onThisDayPath("2026-11-04", "Europe/London"), "/api/memories/on-this-day?date=2026-11-04&timeZone=Europe%2FLondon");
});

test("the memories date comes from the URL only when it is a real day up to today", () => {
  assert.equal(memoryDateParam(null, "2026-12-02"), "2026-12-02");
  assert.equal(memoryDateParam("2026-11-30", "2026-12-02"), "2026-11-30");
  assert.equal(memoryDateParam("2026-12-03", "2026-12-02"), "2026-12-02");
  assert.equal(memoryDateParam("2026-02-30", "2026-12-02"), "2026-12-02");
  assert.equal(memoryDateParam("0202-01-01", "2026-12-02"), "2026-12-02");
  assert.equal(memoryDateParam("tomorrow", "2026-12-02"), "2026-12-02");
  assert.equal(isPickableDate("2024-02-29", "2026-12-02"), true);
  assert.equal(isPickableDate("2026-12-03", "2026-12-02"), false);
});

test("date steps cross months and years, and links leave today out of the URL", () => {
  assert.equal(shiftDate("2026-12-01", -1), "2026-11-30");
  assert.equal(shiftDate("2025-12-31", 1), "2026-01-01");
  assert.equal(memoriesHref("2026-12-02", "2026-12-02"), "/memories");
  assert.equal(memoriesHref("2026-12-01", "2026-12-02"), "/memories?date=2026-12-01");
  assert.equal(memoriesHref("2026-12-02", "2026-12-02", 2025), "/memories?year=2025");
  assert.equal(memoriesHref("2026-12-01", "2026-12-02", 2024), "/memories?date=2026-12-01&year=2024");
  assert.equal(dayOfYear("2025-12-02"), 336);
  assert.equal(dayOfYear("2024-12-02"), 337);
});

test("on this day items group by year, newest first, journal before thoughts", () => {
  const years = memoryYears([thought(7, "2025-12-02"), journal("2025-12-02"), journal("2023-12-02")]);
  assert.deepEqual(years.map((entry) => [entry.year, entry.items.map((item) => item.kind), memoryYearSummary(entry)]), [
    [2025, ["journal", "thought"], "2 words · 1 thought"],
    [2023, ["journal"], "2 words"]
  ]);
  assert.equal(memoryYearSummary(memoryYears([thought(1, "2024-12-02"), thought(2, "2024-12-02")])[0]), "2 thoughts");
  assert.equal(memoryYearParam("2023", years)?.year, 2023);
  assert.equal(memoryYearParam("1999", years)?.year, 2025);
  assert.equal(memoryYearParam(null, []), null);
});

test("unwritten years between the oldest written year and the chosen date collapse into one line", () => {
  assert.deepEqual(unwrittenYears([2025, 2020], 2026), [2024, 2023, 2022, 2021]);
  assert.deepEqual(unwrittenYears([], 2026), []);
  assert.equal(unwrittenLabel([2024, 2023, 2022, 2021]), "Nothing written in 2021 to 2024");
  assert.equal(unwrittenLabel([2023, 2021, 2020, 2019]), "Nothing written in 2023, 2019 to 2021");
  assert.equal(unwrittenLabel([]), "");
});

const model = (over: Partial<MemoriesModel> = {}): MemoriesModel => ({
  today: "2026-12-02", date: "2026-12-02", year: null,
  day: { status: "ready", items: [journal("2025-12-02"), { kind: "thought", id: 9, occurredOn: "2025-12-02", createdAt: "2025-12-02T12:00:00.000Z", title: "A titled idea", typeName: "Idea", excerpt: "An idea" }, journal("2023-12-02")], error: "" },
  timeline: { items: [journal("2026-12-01"), thought(4, "2026-11-30")], loaded: true, loading: false, error: "", cursor: "next" },
  ...over
});
const render = (over: Partial<MemoriesModel> = {}) => renderToStaticMarkup(createElement(MemoriesView, { m: model(over) }));
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

test("the year rail is a list of links that mark the chosen year as the current page", () => {
  const html = render({ year: "2023" });
  assert.match(html, /<nav[^>]*aria-labelledby="memories-rail-title"/);
  assert.match(html, /<a class="yearRow" aria-current="page" href="\/memories\?year=2023">/);
  assert.match(html, /<a(?![^>]*aria-current)[^>]*href="\/memories\?year=2025"[^>]*>/);
  assert.equal(count(html, /aria-current="page"/g), 1);
  assert.ok(html.includes("Nothing written in 2024"));
  assert.ok(!html.includes(" of 2"));
});

test("the reading leaf names the year and weekday, keeps the date in the header and has one ink action", () => {
  const html = render();
  assert.match(html, /<h2 id="memory-reading-title"[^>]*><span class="yearNumeral">2025<\/span><span class="yearMeta">Tuesday · One year ago<\/span><\/h2>/);
  assert.ok(html.includes("Day 336 of the year"));
  assert.equal(count(html, /class="[^"]*\bprimary\b/g), 1);
  assert.match(html, /href="\/journal\/2025-12-02"[^>]*>Open that day/);
  assert.match(html, /href="\/journal\/2026-12-02"[^>]*>Write about it today/);
  assert.match(html, /<strong>A titled idea<\/strong>/);
  assert.match(html, /href="\/thoughts\/9"[^>]*>Open this thought/);
  assert.match(html, /aria-label="Next date" disabled/);
  assert.ok(!html.includes("Back to today"));
});

test("a past date links back to today and steps both ways", () => {
  const html = render({ date: "2026-11-30" });
  assert.match(html, /href="\/memories"[^>]*>Back to today/);
  assert.match(html, /aria-label="Next date, 1 December" href="\/memories\?date=2026-12-01"/);
  assert.match(html, /aria-label="Previous date, 29 November" href="\/memories\?date=2026-11-29"/);
  assert.match(html, /href="\/memories\?date=2026-11-30&amp;year=2025"/);
});

test("other days keep the timeline with day headings, journal word counts and load older memories", () => {
  const html = render();
  assert.match(html, /<h2 id="memories-other-title"[^>]*>Other days<\/h2>/);
  assert.match(html, /<h3 id="memory-day-0"[^>]*tabindex="-1"[^>]*>Tuesday 1 December<span[^>]*>Yesterday<\/span><\/h3>/);
  assert.match(html, /id="memory-item-0"[^>]*href="\/journal\/2026-12-01"/);
  assert.match(html, /id="memory-item-1"[^>]*href="\/thoughts\/4"/);
  assert.ok(html.includes("<strong>2 words</strong>"));
  assert.ok(html.includes(">Load older memories</button>"));
  assert.ok(!render({ timeline: { ...model().timeline, cursor: null } }).includes("Load older memories"));
});

test("a first-time writer sees one empty leaf with the date stepper and one ink action", () => {
  const html = render({ day: { status: "ready", items: [], error: "" }, timeline: { items: [], loaded: true, loading: false, error: "", cursor: null } });
  assert.ok(html.includes("Nothing to look back on yet"));
  assert.ok(html.includes("Pages and thoughts show up here a week after you write them, and on their date a year later."));
  assert.match(html, /class="[^"]*\bprimary\b[^"]*"[^>]*>Write today&#x27;s page/);
  assert.equal(count(html, /class="[^"]*\bprimary\b/g), 1);
  assert.match(html, /aria-label="Previous date, 1 December"/);
  assert.ok(!html.includes("Earlier years"));
  assert.ok(!html.includes("Other days"));
});

test("a date with nothing from earlier years still shows the other days", () => {
  const html = render({ day: { status: "ready", items: [], error: "" } });
  assert.ok(html.includes("Nothing from this day in earlier years"));
  assert.ok(!html.includes("Pages and thoughts show up here"));
  assert.ok(html.includes("Other days"));
});

test("loading and failed days announce themselves", () => {
  assert.match(render({ day: { status: "loading", items: [], error: "" } }), /role="status">Loading memories…/);
  const failed = render({ day: { status: "error", items: [], error: "Unable to load memories." } });
  assert.match(failed, /role="alert">Unable to load memories\./);
  assert.ok(failed.includes(">Retry</button>"));
});

test("Write about it today is a plain button link with a chevron, not an underlined text link", () => {
  const html = render();
  assert.match(html, /<a class="button-link plain" href="\/journal\/2026-12-02">Write about it today<svg/);
});

test("an other-days row keeps type, title and time on one meta line above the preview", () => {
  const item = { ...thought(4, "2026-11-30"), title: "A titled idea", createdAt: new Date(2026, 10, 30, 7, 52).toISOString() };
  const html = render({ timeline: { ...model().timeline, items: [item] } });
  assert.match(html, /<span class="otherKind"><span class="visually-hidden">Uncategorized, <\/span><strong>A titled idea<\/strong><span aria-hidden="true">·<\/span><time dateTime="[^"]*">07:52<\/time><\/span><span class="otherLine">/);
  assert.ok(html.includes(">Monday 30 November<span"));
});

test("the date button shows the day and month, then the weekday, or the year for another year", () => {
  assert.match(render({ date: "2026-11-30" }), /<span class="dateMain">30 November<\/span><span class="dateYear">Monday<\/span>/);
  assert.match(render({ date: "2025-11-30" }), /<span class="dateMain">30 November<\/span><span class="dateYear">2025<\/span>/);
  assert.match(render({ date: "2025-11-30" }), /aria-label="Choose a date, Sunday 30 November 2025"/);
});

test("the reading leaf gives the word count once, in its footer", () => {
  const html = render();
  const leaf = html.slice(html.indexOf('id="memory-reading-title"'), html.indexOf('id="memories-other-title"'));
  assert.equal(count(leaf, /2 words/g), 1);
  assert.match(leaf, /<p class="entryKind"><span>Journal<\/span><\/p>/);
  assert.match(leaf, /<p class="wordCount">2 words · 1 thought<\/p>/);
});

test("a thought with only a title shows its title as the preview, under its type and time", () => {
  const titled = { ...thought(4, "2026-11-30"), title: "Call Sam about the trail", excerpt: "", createdAt: new Date(2026, 10, 30, 7, 52).toISOString() };
  const html = render({ timeline: { ...model().timeline, items: [titled] } });
  assert.match(html, /<span class="otherKind"><span>Uncategorized<\/span><span aria-hidden="true">·<\/span><time dateTime="[^"]*">07:52<\/time><\/span><span class="otherLine">Call Sam about the trail<\/span>/);
  const leafThought = { kind: "thought" as const, id: 9, occurredOn: "2025-12-02", createdAt: "2025-12-02T12:00:00.000Z", title: "Call Sam about the trail", typeName: "Idea", excerpt: "" };
  const leaf = render({ day: { status: "ready", items: [leafThought], error: "" } });
  assert.match(leaf, /<strong>Call Sam about the trail<\/strong>/);
  assert.ok(!leaf.includes('class="thoughtText"'));
  assert.ok(!leaf.includes("Read the rest"));
});
