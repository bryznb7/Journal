import assert from "node:assert/strict";
import test from "node:test";
import { excerpt, firstLine, longPageWords, mondayIndex, yearAgoThisWeek, yearMonths } from "../lib/review-calendar";

test("mondayIndex counts from Monday", () => {
  assert.equal(mondayIndex("2026-11-30"), 0);
  assert.equal(mondayIndex("2026-12-06"), 6);
  assert.equal(mondayIndex("2026-01-01"), 3);
});

test("longPageWords is the median of written days", () => {
  assert.equal(longPageWords([]), 0);
  assert.equal(longPageWords([0, 0]), 0);
  assert.equal(longPageWords([10, 0, 30, 20]), 20);
  assert.equal(longPageWords([10, 40, 30, 20]), 25);
});

test("yearMonths shows a past year from January to December, its written days tinted in two steps", () => {
  const months = yearMonths([{ date: "2025-01-06", words: 10 }, { date: "2025-11-30", words: 90 }, { date: "2025-12-31", words: 40 }, { date: "2026-01-02", words: 500 }], 2025, "2026-12-02");
  assert.deepEqual(months.map((m) => m.month), ["2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12"]);
  assert.equal(months[0].lead, 2);
  assert.equal(months[1].days.length, 28);
  assert.equal(months[0].written, 1);
  assert.equal(months[0].days[5].tint, 1);
  assert.equal(months[10].days[29].tint, 2);
  assert.equal(months[11].days[30].tint, 2);
  assert.equal(months[11].days[30].words, 40);
  assert.ok(months.every((m) => m.days.every((d) => !d.today && !d.future)));
  assert.equal(months.flatMap((m) => m.days).filter((d) => d.words > 0).length, 3);
});

test("yearMonths ends the current year at today's month and marks today and the days to come", () => {
  const months = yearMonths([{ date: "2026-03-14", words: 12 }, { date: "2026-03-15", words: 30 }, { date: "2026-03-20", words: 99 }], 2026, "2026-03-15");
  assert.deepEqual(months.map((m) => m.month), ["2026-01", "2026-02", "2026-03"]);
  const march = months[2];
  assert.equal(march.days[14].today, true);
  assert.equal(march.days[15].future, true);
  assert.equal(march.days[19].words, 0);
  assert.equal(march.written, 2);
});

test("yearMonths draws nothing for a year to come and handles leap years", () => {
  assert.deepEqual(yearMonths([], 2027, "2026-12-02"), []);
  assert.equal(yearMonths([], 2024, "2026-12-02")[1].days.length, 29);
  assert.equal(yearMonths([], 999, "2026-12-02")[0].month, "0999-01");
});

test("yearAgoThisWeek picks the latest written day 52 weeks back", () => {
  const today = "2026-12-02";
  assert.equal(yearAgoThisWeek([{ date: "2025-11-26", words: 5 }], today), null);
  assert.equal(yearAgoThisWeek([{ date: "2025-12-04", words: 5 }], today), null);
  assert.deepEqual(yearAgoThisWeek([{ date: "2025-11-27", words: 5 }, { date: "2025-12-03", words: 9 }, { date: "2025-12-01", words: 0 }], today), { date: "2025-12-03", words: 9 });
});

test("firstLine and excerpt read plain text", () => {
  assert.equal(firstLine("\n\n# Rain all afternoon\nmore"), "Rain all afternoon");
  assert.equal(firstLine("   "), "");
  assert.equal(excerpt("**Bold** walk\n\nhome"), "Bold walk home");
  const long = excerpt("word ".repeat(100), 40);
  assert.ok(long.endsWith("…") && long.length <= 41);
});

test("yearMonths starts at the month of the first page ever when it falls in the year shown", () => {
  assert.deepEqual(yearMonths([{ date: "2026-10-04", words: 12 }], 2026, "2026-12-15", "2026-10-04").map((m) => m.month), ["2026-10", "2026-11", "2026-12"]);
  assert.equal(yearMonths([], 2026, "2026-12-15", "2024-03-01").length, 12);
  assert.equal(yearMonths([], 2025, "2026-12-15", "2025-06-30")[0].month, "2025-06");
  assert.equal(yearMonths([], 2025, "2026-12-15", "2025-06-30").length, 7);
});
