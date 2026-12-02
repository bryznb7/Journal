import assert from "node:assert/strict";
import test from "node:test";
import { changeNote, dashboardStats, earlierDays, relativeDay, reviewYear, weeklySummary } from "../lib/dashboard-stats";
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
  assert.equal(up.words14, 450);
  assert.equal(up.change, 25);
  assert.equal(dashboardStats([row("2026-11-02", 300), row("2026-11-10", 200)], today).change, -33);
});

test("typicalEntry is the median of written days in 91 days", () => {
  const today = "2026-11-14";
  assert.equal(dashboardStats([row("2026-11-01", 100), row("2026-11-02", 300), row("2026-11-03", 200)], today).typicalEntry, 200);
  assert.equal(dashboardStats([row("2026-11-01", 100), row("2026-11-02", 201), row("2026-11-03", 300), row("2026-11-04", 400)], today).typicalEntry, 251);
  assert.equal(dashboardStats([row("2026-08-15", 9000), row("2026-08-16", 100)], today).typicalEntry, 100);
  assert.equal(dashboardStats([], today).typicalEntry, null);
});

test("bestWeekday ties go to Sunday", () => {
  const rows = [row("2026-11-01", 10), row("2026-11-04", 500), row("2026-11-08", 10), row("2026-11-11", 500)];
  assert.equal(dashboardStats(rows, "2026-11-14").bestWeekday, 0);
  assert.equal(dashboardStats([row("2026-11-04", 10)], "2026-11-14").bestWeekday, 3);
  assert.equal(dashboardStats([], "2026-11-14").bestWeekday, null);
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

  assert.equal(changeNote(stats([])), "Last 14 days");
  assert.equal(changeNote(stats([row("2026-11-10", 50)])), "Your first week of words");
  assert.equal(changeNote(stats([row("2026-11-02", 200), row("2026-11-10", 250)])), "Up 25% on the week before");
  assert.equal(changeNote(stats([row("2026-11-02", 300), row("2026-11-10", 200)])), "33% under the week before");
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
    for (const text of [weeklySummary(stats), changeNote(stats)]) assert.doesNotMatch(text, banned);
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
