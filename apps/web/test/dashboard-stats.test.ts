import assert from "node:assert/strict";
import test from "node:test";
import { dashboardStats, earlierDays, relativeDay, reviewYear, weeklySummary } from "../lib/dashboard-stats";
import * as stats from "../lib/dashboard-stats";

const row = (date: string, words: number) => ({ date, words });

test("rolling week spans 31 Dec to 1 Jan", () => {
  const stats = dashboardStats([row("2026-12-28", 100), row("2026-12-31", 300), row("2027-01-02", 300)], "2027-01-03");
  assert.deepEqual(stats.week.map((day) => day.date), ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  assert.equal(stats.weekWords, 700);
  assert.equal(stats.daysThisWeek, 3);
  assert.deepEqual(stats.longest, row("2026-12-31", 300));
  assert.equal(dashboardStats([], "2027-01-03").longest, null);
});

test("change is null when the previous week is empty, rounded otherwise", () => {
  const today = "2026-11-14";
  assert.equal(dashboardStats([row("2026-11-10", 250)], today).change, null);
  const up = dashboardStats([row("2026-11-02", 200), row("2026-11-10", 250)], today);
  assert.equal(up.prevWords, 200);
  assert.equal(up.change, 25);
  assert.equal(dashboardStats([row("2026-11-02", 300), row("2026-11-10", 200)], today).change, -33);
});

test("entriesThisYear counts today's calendar year up to today", () => {
  assert.equal(dashboardStats([row("2026-12-31", 10), row("2027-01-01", 10)], "2027-01-01").entriesThisYear, 1);
  assert.equal(dashboardStats([row("2026-01-01", 10), row("2026-06-30", 10), row("2026-12-31", 10), row("2027-01-01", 10)], "2026-12-31").entriesThisYear, 3);
  assert.equal(dashboardStats([row("2027-01-01", 10), row("2027-01-02", 10)], "2027-01-01").entriesThisYear, 1);
});

test("reviewYear steps back in January", () => {
  assert.equal(reviewYear("2027-01-05"), 2026);
  assert.equal(reviewYear("2027-02-01"), 2027);
});

test("browser today one day after the last row", () => {
  const rows = ["05", "06", "07", "08", "09", "10", "11"].map((day, index) => row(`2026-11-${day}`, (index + 1) * 10));
  const stats = dashboardStats(rows, "2026-11-12");
  assert.deepEqual(stats.week.at(-1), row("2026-11-12", 0));
  assert.equal(stats.weekWords, 20 + 30 + 40 + 50 + 60 + 70);
  assert.equal(stats.daysThisWeek, 6);
});

test("copy table strings", () => {
  const today = "2026-11-14";
  const stats = (rows: { date: string; words: number }[]) => dashboardStats(rows, today);

  assert.equal(weeklySummary(stats([])), "No pages in the last 7 days yet. Today’s page is open whenever you are.");
  assert.equal(weeklySummary(stats([row(today, 1)])), "You wrote on 1 of the last 7 days, 1 word in all, and your longest entry was on Saturday.");
  assert.equal(weeklySummary(stats([row("2026-11-10", 200), row("2026-11-12", 50)])), "You wrote on 2 of the last 7 days, 250 words in all, and your longest entry was on Tuesday.");
  assert.equal(
    weeklySummary(stats([row("2026-11-02", 1000), row("2026-11-10", 1000), row("2026-11-12", 240)])),
    `You wrote on 2 of the last 7 days, ${(1240).toLocaleString()} words in all, and your longest entry was on Tuesday. That’s 24% more than the week before.`
  );
  assert.equal(weeklySummary(stats([row("2026-11-02", 100), row("2026-11-10", 100)])), "You wrote on 1 of the last 7 days, 100 words in all, and your longest entry was on Tuesday.");
  assert.equal(weeklySummary(stats([row("2026-11-02", 300), row("2026-11-10", 200)])), "You wrote on 1 of the last 7 days, 200 words in all, and your longest entry was on Tuesday.");
});

test("no banned words", () => {
  const banned = /missed|broke|broken|failed|lost|behind|should/i;
  const fixtures = [
    [],
    [row("2026-11-14", 1)],
    [row("2026-11-02", 300)],
    [row("2026-11-02", 300), row("2026-11-10", 200)],
    [row("2026-11-02", 200), row("2026-11-10", 250)],
    [row("2026-11-02", 100), row("2026-11-10", 100)],
    [row("2026-11-08", 5000), row("2026-11-09", 3), row("2026-11-14", 1240)]
  ];
  for (const rows of fixtures) {
    const stats = dashboardStats(rows, "2026-11-14");
    assert.doesNotMatch(weeklySummary(stats), banned);
  }
});

test("Home has no streak helper", () => {
  assert.equal("streakNote" in stats, false);
});

test("earlierDays: the three latest written days, then up to two open days since the first page", () => {
  const today = "2026-12-02";
  const rows = [row("2026-11-20", 40), row("2026-11-27", 32), row("2026-11-28", 62), row("2026-11-30", 36), row(today, 66)];
  assert.deepEqual(earlierDays(rows, today), {
    written: [row("2026-11-30", 36), row("2026-11-28", 62), row("2026-11-27", 32)],
    open: ["2026-12-01", "2026-11-29"]
  });
  assert.deepEqual(earlierDays([], today), { written: [], open: [] });
  assert.deepEqual(earlierDays([row(today, 5)], today), { written: [], open: [] });
  assert.deepEqual(earlierDays([row("2026-11-30", 10)], today), { written: [row("2026-11-30", 10)], open: ["2026-12-01"] });
  assert.deepEqual(earlierDays([row("2026-12-01", 0), row("2026-11-30", 10)], today).open, ["2026-12-01"]);
});

test("relativeDay", () => {
  assert.equal(relativeDay("2026-12-02", "2026-12-02"), "Today");
  assert.equal(relativeDay("2026-12-01", "2026-12-02"), "Yesterday");
  assert.equal(relativeDay("2027-01-01", "2027-01-02"), "Yesterday");
  assert.equal(relativeDay("2026-11-30", "2026-12-02"), "30 Nov");
  assert.equal(relativeDay("2025-11-30", "2026-12-02"), "30 Nov 2025");
});

test("entryWords counts words the way the API does, and blank entries hold only the ADR 0019 characters", () => {
  assert.equal(stats.entryWords(""), 0);
  assert.equal(stats.entryWords(" \n\t"), 0);
  assert.equal(stats.entryWords("\u0085﻿  　"), 0);
  assert.equal(stats.entryWords("one\u0085two﻿three four"), 4);
  assert.equal(stats.entryWords("  Morning walk by the river.  "), 5);
  assert.equal(stats.entryWords("v"), 1);
  assert.equal(stats.isBlankEntry(" \n\u0085﻿    "), true);
  assert.equal(stats.isBlankEntry("​"), false);
  assert.equal(stats.isBlankEntry("v"), false);
});

test("withSavedDay puts a saved day's words into the activity and drops a day saved blank", () => {
  const today = "2026-12-08";
  const activity = [row("2026-11-30", 40), row("2026-12-07", 12)];
  const written = stats.withSavedDay(activity, { date: today, content: "Morning walk by the river." });
  assert.deepEqual(written, [row("2026-11-30", 40), row("2026-12-07", 12), row(today, 5)]);
  assert.equal(activity.length, 2);
  const x = dashboardStats(written, today);
  assert.equal(x.weekWords, 17);
  assert.equal(x.entriesThisYear, 3);
  assert.equal(weeklySummary(x), "You wrote on 2 of the last 7 days, 17 words in all, and your longest entry was on Monday.");
  assert.deepEqual(stats.withSavedDay(written, { date: today, content: "Then tea." }).at(-1), row(today, 2));
  const cleared = stats.withSavedDay(written, { date: today, content: " \u0085﻿ " });
  assert.deepEqual(cleared, activity);
  assert.equal(dashboardStats(cleared, today).entriesThisYear, 2);
  assert.deepEqual(stats.withSavedDay([row("2026-12-01", 3), row("2026-12-05", 4)], { date: "2026-12-03", content: "a b" }).map((day) => day.date), ["2026-12-01", "2026-12-03", "2026-12-05"]);
  assert.equal(stats.withSavedDay(activity, null), activity);
  assert.deepEqual(earlierDays(stats.withSavedDay([], { date: "2026-12-07", content: "Yesterday." }), today), { written: [row("2026-12-07", 1)], open: [] });
});
