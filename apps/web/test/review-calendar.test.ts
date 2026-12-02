import assert from "node:assert/strict";
import test from "node:test";
import { excerpt, firstLine, lastTwelveMonths, longPageWords, mondayIndex, yearAgoThisWeek } from "../lib/review-calendar";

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

test("lastTwelveMonths ends in today's month and marks today, the future and two tints", () => {
  const months = lastTwelveMonths([{ date: "2026-01-05", words: 10 }, { date: "2026-11-30", words: 90 }, { date: "2026-12-01", words: 40 }, { date: "2025-12-31", words: 500 }], "2026-12-02");
  assert.equal(months.length, 12);
  assert.equal(months[0].month, "2026-01");
  assert.equal(months[11].month, "2026-12");
  assert.equal(months[0].lead, 3);
  assert.equal(months[1].days.length, 28);
  assert.equal(months[0].written, 1);
  const december = months[11];
  assert.equal(december.days.length, 31);
  assert.equal(december.days[1].today, true);
  assert.equal(december.days[1].future, false);
  assert.equal(december.days[2].future, true);
  assert.equal(months[0].days[4].tint, 1);
  assert.equal(months[10].days[29].tint, 2);
  assert.equal(december.days[0].tint, 2);
  assert.equal(december.days[5].tint, 0);
});

test("lastTwelveMonths crosses the year boundary", () => {
  const months = lastTwelveMonths([], "2027-02-28");
  assert.deepEqual(months.map((m) => m.month).slice(0, 2), ["2026-03", "2026-04"]);
  assert.equal(months.at(-1)!.month, "2027-02");
  assert.ok(months.every((m) => m.written === 0 && m.days.every((d) => d.tint === 0)));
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
