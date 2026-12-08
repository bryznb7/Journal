import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { clockTime, dateSpan, dayMonth, dayRange, dayTime, fullDate, fullDay, localDateString, localDayRange, longDay, monthName, monthYear, shortDay, weekdayOf } from "../lib/dates";

test("localDayRange spans local midnights across a 23-hour DST day", () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    assert.deepEqual(localDayRange("2026-03-08"), { from: "2026-03-08T05:00:00.000Z", to: "2026-03-09T04:00:00.000Z" });
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("localDateString uses local calendar fields", () => {
  assert.equal(localDateString(new Date(2026, 8, 7, 23, 45)), "2026-09-07");
  assert.equal(localDateString(new Date(2026, 0, 1, 0, 15)), "2026-01-01");
});


test("long days read weekday, day and month, with the year only when it is not this year", () => {
  assert.equal(longDay("2026-12-02", "2026-12-02"), "Wednesday 2 December");
  assert.equal(longDay("2025-12-02", "2026-12-02"), "Tuesday 2 December 2025");
  assert.equal(longDay("2026-01-05", "2026-12-02"), "Monday 5 January");
  assert.equal(longDay("2027-03-09", "2026-12-02"), "Tuesday 9 March 2027");
});

test("days without a weekday read day and month", () => {
  assert.equal(dayMonth("2026-12-02", "2026-12-02"), "2 December");
  assert.equal(dayMonth("2025-12-02", "2026-12-02"), "2 December 2025");
  assert.equal(dayMonth("2026-03-31", "2026-12-02"), "31 March");
});

test("short days abbreviate the month, with the year only when it is not this year", () => {
  assert.equal(shortDay("2026-12-02", "2026-12-02"), "2 Dec");
  assert.equal(shortDay("2025-12-02", "2026-12-02"), "2 Dec 2025");
  assert.equal(shortDay("2026-09-30", "2026-12-02"), "30 Sep");
  assert.equal(shortDay("2026-05-14", "2026-12-02"), "14 May");
});

test("ranges join two short days with to and put a year on an end only when it is not this year", () => {
  assert.equal(dayRange("2026-11-26", "2026-12-02", "2026-12-02"), "26 Nov to 2 Dec");
  assert.equal(dayRange("2025-12-29", "2026-01-04", "2026-01-04"), "29 Dec 2025 to 4 Jan");
  assert.equal(dayRange("2025-01-01", "2025-12-31", "2026-12-02"), "1 Jan 2025 to 31 Dec 2025");
});

test("full dates always carry the year, for paper read long after this year", () => {
  assert.equal(fullDate("2026-09-02"), "2 September 2026");
  assert.equal(fullDay("2026-09-02"), "Wednesday 2 September 2026");
  assert.equal(fullDay("2024-02-29"), "Thursday 29 February 2024");
  assert.equal(fullDay("2000-01-01"), "Saturday 1 January 2000");
});

test("date spans read whole years as years and other spans from the widest unit down", () => {
  assert.equal(dateSpan("2026-01-01", "2026-12-31"), "2026");
  assert.equal(dateSpan("2016-01-01", "2025-12-31"), "2016 to 2025");
  assert.equal(dateSpan("2026-09-02", "2026-09-02"), "2 September 2026");
  assert.equal(dateSpan("2026-06-03", "2026-06-09"), "3 to 9 June 2026");
  assert.equal(dateSpan("2026-03-03", "2026-06-09"), "3 March to 9 June 2026");
  assert.equal(dateSpan("2024-03-03", "2026-06-09"), "3 March 2024 to 9 June 2026");
  assert.equal(dateSpan("2024-02-01", "2024-02-29"), "1 to 29 February 2024");
  assert.equal(dateSpan("2026-01-01", "2026-06-30"), "1 January to 30 June 2026");
});

test("weekday and month names are English and independent of the runtime locale", () => {
  assert.equal(weekdayOf("2026-12-02"), "Wednesday");
  assert.equal(weekdayOf("2026-12-02", "short"), "Wed");
  assert.equal(weekdayOf("2026-12-06", "short"), "Sun");
  assert.equal(monthName("2026-12"), "December");
  assert.equal(monthName("2026-03-14"), "March");
  assert.equal(monthYear("2026-12"), "December 2026");
  assert.equal(monthYear("2025-01-09"), "January 2025");
});

test("times are 24-hour with two-digit hours", () => {
  assert.equal(clockTime(new Date(2026, 11, 2, 7, 52)), "07:52");
  assert.equal(clockTime(new Date(2026, 11, 2, 0, 5)), "00:05");
  assert.equal(clockTime(new Date(2026, 11, 2, 23, 59)), "23:59");
  assert.equal(clockTime(new Date(2026, 11, 2, 12, 0)), "12:00");
});

test("a day and time joins a short day and the time", () => {
  assert.equal(dayTime(new Date(2026, 11, 2, 7, 52), "2026-12-02"), "2 Dec, 07:52");
  assert.equal(dayTime(new Date(2025, 11, 2, 23, 59), "2026-12-02"), "2 Dec 2025, 23:59");
  assert.equal(dayTime(new Date(2026, 0, 9, 0, 5), "2026-12-02"), "9 Jan, 00:05");
});

test("screens format dates and times only through lib/dates", () => {
  const walk = (dir: URL): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return walk(new URL(`${entry.name}/`, dir));
    return /\.(ts|tsx)$/.test(entry.name) ? [fileURLToPath(new URL(entry.name, dir))] : [];
  });
  const roots = ["app", "components", "features", "lib"].flatMap((name) => walk(new URL(`../${name}/`, import.meta.url)));
  const banned = /toLocaleDateString|toLocaleTimeString|dateStyle|timeStyle|Intl\.DateTimeFormat\(\s*["'a-z]/;
  for (const file of roots) assert.ok(!banned.test(readFileSync(file, "utf8")), file);
});
