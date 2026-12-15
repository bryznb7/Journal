import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReviewNav } from "../features/review/review-nav";
import { WeekView, weekTextDates, type WeekModel } from "../features/review/week-page";
import { YearView, type YearModel } from "../features/review/year-page";
import { goalsCompletedIn, goalsDue, weekdayName, weekSummary } from "../lib/review";
import type { Dashboard, Thought, WishlistItem, YearReview } from "../lib/types";

test("weekSummary covers the last seven days oldest first", () => {
  const s = weekSummary(
    [
      { date: "2026-10-28", words: 99 },
      { date: "2026-11-04", words: 30 },
      { date: "2026-11-01", words: 20 },
    ],
    "2026-11-04",
  );
  assert.equal(s.days.length, 7);
  assert.equal(s.days[0].date, "2026-10-29");
  assert.equal(s.days[0].words, 0);
  assert.equal(s.days[6].date, "2026-11-04");
  assert.equal(s.daysWritten, 2);
  assert.equal(s.totalWords, 50);
});

const item = (id: number, endsOn: string, state: string) => ({ id, endsOn, state }) as WishlistItem;

test("goalsDue flags overdue, excludes finished and far items, sorts by endsOn", () => {
  const due = goalsDue(
    [
      item(1, "2026-11-10", "upcoming"),
      item(2, "2026-11-03", "active"),
      item(3, "2026-11-04", "active"),
      item(4, "2026-11-04", "complete"),
      item(5, "2026-11-04", "dropped"),
      item(6, "2026-11-11", "active"),
      item(7, "2026-10-01", "overdue"),
    ],
    "2026-11-04",
  );
  assert.deepEqual(
    due.map((d) => [d.item.id, d.overdue]),
    [[7, true], [2, true], [3, false], [1, false]],
  );
});

test("goalsCompletedIn counts only local-year completions", () => {
  const at = (y: number, m: number, d: number) => ({ completedAt: new Date(y, m, d).toISOString() }) as WishlistItem;
  const items = [at(2025, 11, 31), at(2026, 0, 1), at(2025, 0, 1), { completedAt: null } as WishlistItem];
  assert.equal(goalsCompletedIn(items, 2025), 2);
});

test("weekdayName follows Go time.Weekday, Sunday first", () => {
  assert.equal(weekdayName(0), "Sunday");
  assert.equal(weekdayName(1), "Monday");
  assert.equal(weekdayName(6), "Saturday");
});

const dashboardWith = (activity: { date: string; words: number }[]): Dashboard => ({
  month: { daysWritten: 0, wordsWritten: 0, elapsedDays: 1, completionPercent: 0 },
  streak: { count: 0, endsOn: null },
  recentThoughts: [],
  wishlist: { active: 0, completed: 0, dropped: 0 },
  birthDate: null,
  activity,
});
const goal = (id: number, over: Partial<WishlistItem> = {}): WishlistItem => ({
  id, title: `Goal ${id}`, notes: "", category: "", progress: 40, startsOn: "2026-11-01", endsOn: "2026-12-05",
  completedAt: null, droppedAt: null, createdAt: "", updatedAt: "", state: "active", ...over,
});
const thought = (id: number): Thought => ({ id, typeId: null, typeName: "Idea", title: `Thought ${id}`, content: "body", createdAt: "2026-11-30T10:00:00", updatedAt: "" });
const count = (html: string, text: string) => html.split(text).length - 1;
const weekActivity = [{ date: "2025-12-02", words: 50 }, { date: "2026-11-26", words: 36 }, { date: "2026-11-27", words: 32 }, { date: "2026-11-30", words: 64 }];
const week = (over: Partial<WeekModel> = {}): WeekModel => ({
  today: "2026-12-02", dashboard: dashboardWith(weekActivity), thoughts: [thought(1), thought(2)], goals: [goal(1), goal(2, { endsOn: "2027-03-01" })],
  texts: { "2026-11-26": "# Rain all afternoon\nmore", "2025-12-02": "First snow of the year." }, ...over,
});
const renderWeek = (over: Partial<WeekModel> = {}) => renderToStaticMarkup(createElement(WeekView, { m: week(over) }));

test("week review keeps the sentence and the three headings, with proofs that jump to them", () => {
  const html = renderWeek();
  assert.match(html, /You wrote on <strong[^>]*>3 of the last 7 days<\/strong>, 132 words in all\./);
  assert.match(html, /<strong[^>]*>2 thoughts<\/strong> captured/);
  assert.match(html, /<strong[^>]*>1 goal<\/strong> is due or overdue\./);
  assert.doesNotMatch(html, /href="#week-/);
  for (const [id, name] of [["week-journal", "Journal"], ["week-thoughts", "Thoughts"], ["week-goals", "Goals due or overdue"]]) assert.match(html, new RegExp(`<h2 id="${id}"[^>]*>${name}</h2>`));
  assert.ok(html.includes('href="/wishlist"'));
  assert.ok(html.includes("Goal 1") && !html.includes("Goal 2"));
});

test("week strip: seven leaves, today marked once, word counts only in the ledger", () => {
  const html = renderWeek();
  const strip = html.slice(html.indexOf('id="week-days"'), html.indexOf('aria-label="This week"'));
  assert.equal(count(strip, "<li>"), 7);
  assert.equal(count(html, 'aria-current="date"'), 1);
  assert.ok(strip.includes('<span class="visually-hidden">, write today’s page</span>'));
  assert.equal(count(strip, "aria-label="), 0);
  assert.ok(!strip.includes("words"));
  assert.equal(count(html, "36 words"), 1);
  assert.equal(count(html, "64 words"), 1);
});

test("week ledger: only written days are listed, with today's write link; the strip keeps the invites", () => {
  const html = renderWeek();
  const ledger = html.slice(html.indexOf('id="week-journal"'), html.indexOf('id="week-thoughts"'));
  assert.ok(ledger.includes("Rain all afternoon") && !ledger.includes("more"));
  assert.equal(count(ledger, "Add a few lines"), 0);
  assert.equal(count(ledger, 'href="/journal/'), 4);
  assert.equal(count(ledger, "Write today’s page"), 1);
  assert.equal(count(html, "button-link primary"), 2);
});

test("week with today written has no write link", () => {
  const html = renderWeek({ dashboard: dashboardWith([...weekActivity, { date: "2026-12-02", words: 10 }]) });
  assert.ok(!html.includes("Write today’s page"));
  assert.ok(!html.includes("button-link primary"));
});

test("a year ago this week quotes the latest written day 52 weeks back, and hides when there is none", () => {
  const html = renderWeek();
  assert.match(html, /<h2 id="week-ago"[^>]*>A year ago this week<\/h2>/);
  assert.ok(html.includes("First snow of the year."));
  assert.ok(html.includes('href="/journal/2025-12-02"'));
  assert.ok(!renderWeek({ texts: null }).includes("First snow"));
  assert.ok(renderWeek({ texts: null }).includes("A year ago this week"));
  assert.ok(!renderWeek({ dashboard: dashboardWith(weekActivity.slice(1)) }).includes("A year ago this week"));
});

test("weekTextDates asks for this week's written days and the year-ago day", () => {
  assert.deepEqual(weekTextDates(week()), ["2026-11-26", "2026-11-27", "2026-11-30", "2025-12-02"]);
});

const review: YearReview = {
  year: 2026, daysWritten: 183, totalWords: 7972,
  longestEntry: { date: "2026-11-30", words: 64 },
  busiestWeekday: { weekday: 1, days: 27 },
  longestStreak: { count: 6, startsOn: "2026-11-19", endsOn: "2026-11-24" },
  days: [{ date: "2026-01-05", words: 20 }, { date: "2026-11-30", words: 64 }, { date: "2026-12-02", words: 30 }],
};
const yearModel = (over: Partial<YearModel> = {}): YearModel => ({
  year: 2026, today: "2026-12-02", review,
  goals: [goal(1, { state: "complete", completedAt: new Date(2026, 5, 10).toISOString(), title: "Paint the hallway" }), goal(2, { state: "complete", completedAt: new Date(2025, 5, 10).toISOString() })],
  ...over,
});
const renderYear = (over: Partial<YearModel> = {}) => renderToStaticMarkup(createElement(YearView, { m: yearModel(over) }));

test("year review says the totals as words and the longest stretch once", () => {
  const html = renderYear();
  for (const text of ["183 days written", "of 336 so far", "7,972 words", "about 44 on a day you wrote", "Most on Mondays", "27 of them", "1 goal finished"]) assert.ok(html.includes(text), text);
  assert.equal(count(html, "in a row"), 1);
  assert.match(html, /Your longest stretch: 6 days in a row, <a[^>]*href="\/journal\/2026-11-19"/);
  assert.match(html, /Your longest page ran to 64 words, on <a[^>]*href="\/journal\/2026-11-30"/);
  assert.ok(html.includes("Paint the hallway") && !html.includes("Goal 2"));
  assert.match(html, /<a class="plain [^"]*" href="\/life">See your life in weeks<svg/);
});

test("year review shows the year's months with headings that open each month and written days that open their page", () => {
  const html = renderYear();
  const months = html.slice(html.indexOf('id="year-pages"'));
  assert.ok(html.includes(">Month by month</h2>") && !html.includes("last twelve months"));
  assert.ok(months.indexOf("Shorter pages") < months.indexOf("Longer pages"));
  assert.ok(months.indexOf("Longer pages") < months.indexOf("<h3"));
  assert.equal(count(months, "<h3"), 12);
  assert.ok(months.includes('href="/journal/2026-01-01"') && months.includes('href="/journal/2026-12-01"'));
  assert.match(months, /href="\/journal\/2026-01-01"><span class="[^"]*">January<\/span><span class="[^"]*">1 day<\/span><\/a>/);
  assert.ok(months.includes('aria-label="Monday 5 January, 20 words" href="/journal/2026-01-05"'));
  assert.ok(months.includes('aria-label="Wednesday 2 December, 30 words, today"'));
  assert.ok(!renderYear({ review: { ...review, days: undefined as never } }).includes('id="year-pages"'));
});

test("a past year shows its own January to December, not the last twelve months", () => {
  const past: YearReview = { ...review, year: 2025, days: [{ date: "2025-01-06", words: 12 }, { date: "2025-12-31", words: 40 }] };
  const months = renderYear({ year: 2025, review: past }).split('id="year-pages"')[1].split('id="year-lines"')[0];
  assert.equal(count(months, "<h3"), 12);
  assert.ok(months.includes('href="/journal/2025-01-01"') && months.includes('href="/journal/2025-12-01"'));
  assert.ok(!months.includes('href="/journal/2026-'));
  assert.ok(months.includes('aria-label="Monday 6 January 2025, 12 words" href="/journal/2025-01-06"'));
  assert.ok(months.includes('aria-label="Wednesday 31 December 2025, 40 words" href="/journal/2025-12-31"'));
  assert.ok(!months.includes(", today"));
  const early = renderYear({ today: "2026-03-15", review: { ...review, days: [{ date: "2026-03-01", words: 5 }] } }).split('id="year-pages"')[1];
  assert.equal(count(early, "<h3"), 3);
});

test("an empty year keeps its note", () => {
  const html = renderYear({ year: 2025, review: { year: 2025, daysWritten: 0, totalWords: 0, longestEntry: null, busiestWeekday: null, longestStreak: null, days: [] }, goals: [] });
  assert.ok(html.includes("No entries in 2025."));
  assert.ok(!html.includes("The year in a few lines"));
  assert.ok(!html.includes("Print this year"));
});

test("a year with pages links Print this year to the print view of that whole year", () => {
  assert.match(renderYear(), /<a class="plain" href="\/print\?from=2026-01-01&amp;to=2026-12-31">.*Print this year<\/a>/);
  assert.match(renderYear({ year: 2024 }), /href="\/print\?from=2024-01-01&amp;to=2024-12-31"/);
});

test("review navigation: Week and Year switch, Previous year always, Next year only before the current year", () => {
  const nav = (year: number) => renderToStaticMarkup(createElement(ReviewNav, { period: "year", year, currentYear: 2026 }));
  const now = nav(2026);
  assert.match(now, /<nav[^>]*aria-label="Review period"/);
  assert.match(now, /aria-current="page" href="\/year\/2026">Year/);
  assert.match(now, /href="\/year\/2025">.*Previous year<\/a>/);
  assert.ok(!now.includes('href="/year/2027"'));
  assert.match(now, /<button[^>]*aria-disabled="true" aria-label="Next year, not yet">Next year</);
  const past = nav(2024);
  assert.match(past, /href="\/year\/2025">Next year/);
  assert.match(past, /aria-current="true" href="\/year\/2026">Year/);
  const weekNav = renderToStaticMarkup(createElement(ReviewNav, { period: "week", year: 2026, currentYear: 2026 }));
  assert.match(weekNav, /aria-current="page" href="\/week">Week/);
  assert.ok(!weekNav.includes("Previous year"));
});

test("a year that holds the first page ever starts there and counts days since it", () => {
  const html = renderYear({ first: "2026-10-04", review: { ...review, daysWritten: 3, days: [{ date: "2026-10-04", words: 20 }, { date: "2026-11-30", words: 64 }, { date: "2026-12-02", words: 30 }] } });
  assert.ok(html.includes("3 days written") && html.includes("since 4 October") && !html.includes("so far"));
  assert.ok(!html.includes("January") && html.includes("October"));
  assert.ok(renderYear({ first: "2024-01-05" }).includes("of 336 so far"));
});
