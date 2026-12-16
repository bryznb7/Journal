import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomeView } from "../features/dashboard/home-view";
import { weeklySummary, dashboardStats } from "../lib/dashboard-stats";
import type { Dashboard, MemoryItem, Thought, WishlistItem } from "../lib/types";

const today = "2027-01-05";
const row = (date: string, words: number) => ({ date, words });
const goal = (id: number, over: Partial<WishlistItem> = {}): WishlistItem => ({
  id, title: `Goal ${id}`, notes: "", category: "", progress: 40, startsOn: "2026-12-01", endsOn: "2027-02-01",
  completedAt: null, droppedAt: null, createdAt: "", updatedAt: "", state: "active", ...over
});
const thought = (id: number) => ({ id, title: `Thought ${id}`, content: "body", typeName: "Idea", createdAt: "2027-01-05T09:00:00" }) as unknown as Thought;
const activity = [row("2026-12-20", 120), row("2026-12-31", 300), row("2027-01-02", 200), row("2027-01-04", 100), row("2027-01-05", 50)];
const dashboard = (over: Partial<Dashboard> = {}): Dashboard => ({
  month: { daysWritten: 3, wordsWritten: 350, elapsedDays: 5, completionPercent: 60 },
  streak: { count: 2, endsOn: today },
  recentThoughts: [1, 2, 3, 4, 5, 6].map(thought),
  wishlist: { active: 7, completed: 2, dropped: 1 },
  birthDate: "1990-06-15",
  activity,
  ...over
});
const memory: MemoryItem = { kind: "journal", date: "2026-01-05", occurredOn: "2026-01-05", excerpt: "An old page", wordCount: 3 };
const older: MemoryItem = { kind: "journal", date: "2024-01-05", occurredOn: "2024-01-05", excerpt: "An older page", wordCount: 3 };
const empty = { activity: [], streak: { count: 0, endsOn: null }, month: { daysWritten: 0, wordsWritten: 0, elapsedDays: 5, completionPercent: 0 }, recentThoughts: [] };
const model = (over = {}) => ({ today, dashboard: dashboard(), memories: [memory], goals: [1, 2, 3, 4, 5, 6].map((id) => goal(id)), ...over });
const render = (over = {}) => renderToStaticMarkup(createElement(HomeView, { m: model(over), editor: createElement("p", { id: "editor-slot" }, "EDITOR") }));
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
const region = (html: string, id: string) => html.slice(html.indexOf(`aria-labelledby="${id}"`), html.indexOf("</section>", html.indexOf(`aria-labelledby="${id}"`)));

test("today's leaf comes first and holds the editor, then the rail, then goals and thoughts", () => {
  const html = render();
  assert.ok(!html.includes("<h1"));
  assert.match(html, /^<div class="home"><div class="grid"><div class="slot"><p id="editor-slot">/);
  assert.ok(html.indexOf("editor-slot") < html.indexOf('id="home-week"'));
  assert.ok(html.indexOf('id="home-week"') < html.indexOf('id="home-memory"'));
  assert.ok(html.indexOf('id="home-memory"') < html.indexOf('id="home-earlier"'));
  assert.ok(html.indexOf('id="home-earlier"') < html.indexOf('id="home-goals"'));
  assert.ok(html.indexOf('id="home-goals"') < html.indexOf('id="home-thoughts"'));
  assert.ok(html.indexOf('id="home-thoughts"') < html.indexOf('id="home-year"'));
  assert.equal(count(html, /class="[^"]*\bprimary\b/g), 0);
  for (const section of ["journal", "memories", "wishlist", "thoughts"]) assert.ok(html.includes(`data-section="${section}"`), section);
});

test("the rail and the goals and thoughts sit on flat panels, leaving the day leaf as the one leaf", () => {
  const html = render();
  assert.equal(count(html, /class="leaf\b/g), 0);
  assert.equal(count(html, /class="panel rail"/g), 1);
  assert.equal(count(html, /class="panel below"/g), 1);
});

test("Last 7 days: one strip, word counts under the days, one caption, today marked", () => {
  const html = render();
  const week = region(html, "home-week");
  assert.ok(week.includes('>Last 7 days</h2>'));
  assert.equal(count(html, /aria-label="Last 7 days"/g), 1);
  assert.equal(count(week, /<li>/g), 7);
  assert.equal(count(week, /<span class="visually-hidden">, (?:\d[\d,]* words?|not written)<\/span>/g), 7);
  assert.equal(count(week, /<a [^>]*aria-label=/g), 0);
  assert.equal(count(week, /aria-current="date"/g), 1);
  assert.match(week, /class="day today"[^>]*aria-current="date"/);
  assert.equal(count(week, /class="dayWords"/g), 4);
  assert.equal(count(week, /class="dayDash"/g), 3);
  assert.equal(count(week, /Words written each day/g), 1);
  assert.ok(!/class="dayWords">[^<]*words/.test(week));
  assert.ok(week.includes(weeklySummary(dashboardStats(activity, today))));
  assert.match(week, /href="\/week"[^>]*>Review your week/);
});

test("no streak line anywhere", () => {
  for (const html of [render(), render({ dashboard: dashboard({ streak: { count: 9, endsOn: today } }) }), render({ dashboard: dashboard(empty) })]) {
    assert.doesNotMatch(html, /in a row|streak|Write today to make it|fresh start|Today is written/i);
  }
});

test("a year ago today offers that day and the other year", () => {
  const html = region(render({ memories: [memory, older] }), "home-memory");
  assert.ok(html.includes(">A year ago today</h2>"));
  assert.ok(html.includes("An old page"));
  assert.match(html, /href="\/journal\/2026-01-05"[^>]*>Open that day/);
  assert.match(html, /href="\/journal\/2024-01-05"[^>]*>Also on this day in 2024/);
  assert.match(html, /href="\/memories"[^>]*>All memories/);
  assert.ok(!region(render(), "home-memory").includes("Also on this day"));
  assert.ok(region(render({ memories: [older] }), "home-memory").includes(">3 years ago today</h2>"));
});

test("a thought memory shows its title and links to the thought", () => {
  const thoughtMemory: MemoryItem = { kind: "thought", id: 901, occurredOn: "2026-01-05", createdAt: "2026-01-05T09:00:00.000Z", title: "Thought title", typeName: "Idea", excerpt: "bare excerpt" };
  const html = render({ memories: [thoughtMemory] });
  assert.match(html, /href="\/thoughts\/901"[^>]*>Open that thought/);
  assert.ok(html.includes("Thought title"));
  assert.ok(!html.includes("bare excerpt"));
});

test("earlier days list written days first, then open days softly", () => {
  const html = region(render(), "home-earlier");
  const written = [...html.matchAll(/class="pastRow" href="\/journal\/([\d-]+)"|href="\/journal\/([\d-]+)" class="pastRow"/g)].map((m) => m[1] ?? m[2]);
  assert.deepEqual(written, ["2027-01-04", "2027-01-02", "2026-12-31"]);
  assert.ok(html.includes("100 words"));
  assert.equal(count(html, /Add a few lines/g), 2);
  assert.ok(html.lastIndexOf("pastRow") < html.indexOf("Add a few lines"));
  assert.match(html, /href="\/journal\/2027-01-03"[^>]*class="openRow"|class="openRow"[^>]*href="\/journal\/2027-01-03"/);
});

test("goals show progress and the end date, never a status word", () => {
  const html = render({ goals: [goal(1, { progress: 75 }), goal(2, { state: "overdue", endsOn: "2027-01-01" }), goal(3, { endsOn: "2028-03-01" }), goal(4, { endsOn: "2029-01-01" })] });
  const goals = region(html, "home-goals");
  assert.equal(count(goals, /class="goal"/g), 3);
  assert.ok(goals.includes(">75%<"));
  assert.match(goals, /--progress:75%/);
  assert.ok(goals.includes("Ended "));
  assert.ok(goals.includes("2028"));
  assert.doesNotMatch(goals, /On track|Behind|Overdue|Starts|Completed/);
  assert.match(goals, /href="\/wishlist"[^>]*>All goals/);
});

test("latest thoughts: three, each a link with its type and day", () => {
  const html = region(render(), "home-thoughts");
  assert.equal(count(html, /href="\/thoughts\/\d+"/g), 3);
  assert.ok(html.includes("Idea") && html.includes("Today"));
  assert.match(html, /href="\/thoughts"[^>]*>See all/);
});

test("your year links to the review year", () => {
  const html = render();
  assert.ok(html.includes('>Your year</h2>'));
  assert.ok(html.includes("3 pages so far this year."));
  assert.match(html, /href="\/year\/2026"[^>]*>Year in review/);
});

test("empty account", () => {
  const html = render({ dashboard: dashboard(empty), memories: [], goals: [] });
  assert.ok(html.includes("No pages in the last 7 days yet. Today’s page is open whenever you are."));
  assert.equal(count(html, /class="dayWords"/g), 0);
  assert.ok(html.includes("0 pages so far this year."));
  assert.ok(!html.includes("Add a few lines"));
  assert.ok(html.includes("Your earlier pages gather here once you have written a few."));
  assert.ok(region(html, "home-memory").includes(">On this day</h2>"));
  assert.ok(html.includes("Nothing from this day in earlier years yet."));
  assert.match(html, /href="\/wishlist"[^>]*>Add a goal/);
  assert.match(html, /href="\/thoughts\/new"[^>]*>New thought/);
  assert.ok(!html.includes("Welcome"));
});

test("optional loads", () => {
  assert.ok(!render({ memories: null }).includes('id="home-memory"'));
  const goalsNull = render({ goals: null });
  assert.ok(goalsNull.includes(">Goals</h2>") && goalsNull.includes("All goals"));
  assert.ok(!goalsNull.includes("Add a goal"));
});

test("long titles stay whole in their link", () => {
  const title = "x".repeat(300);
  assert.match(render({ goals: [goal(1, { title })] }), new RegExp(`<a[^>]*href="/wishlist"[^>]*>(?:<span[^>]*>)+${title}<`));
});

test("day marks announce localised, pluralised word counts", () => {
  const html = render({ dashboard: dashboard({ activity: [row("2027-01-04", 1), row("2027-01-05", 1234)] }) });
  assert.ok(html.includes(", 1 word</span>"));
  assert.ok(html.includes(", 1,234 words</span>"));
});

test("a brand-new account sees What's in Nowment until its first page is saved", () => {
  const fresh = dashboard({ ...empty, wishlist: { active: 0, completed: 0, dropped: 0 } });
  const html = render({ dashboard: fresh, memories: [], goals: [] });
  assert.ok(html.includes(">What’s in Nowment</h2>"));
  for (const [href, name, text] of [["/journal", "Journal", "A page for every day"], ["/thoughts", "Thoughts", "Small ideas, any time"], ["/memories", "Memories", "Your pages come back a year later"], ["/wishlist", "Goals", "Things you want to do"]]) {
    assert.match(html, new RegExp(`href="${href}"[^>]*>.*?<strong>${name}</strong><span>${text}</span>`));
  }
  assert.ok(html.includes("EDITOR"));
  for (const id of ["home-week", "home-memory", "home-earlier", "home-goals", "home-thoughts", "home-year"]) assert.ok(!html.includes(`id="${id}"`), id);
  assert.ok(!render({ dashboard: { ...fresh, activity: [row(today, 12)] }, memories: [], goals: [] }).includes("What’s in Nowment"));
  assert.ok(!render({ dashboard: { ...fresh, recentThoughts: [thought(1)] }, memories: [], goals: [] }).includes("What’s in Nowment"));
  assert.ok(!render({ dashboard: { ...fresh, wishlist: { active: 0, completed: 0, dropped: 1 } }, memories: [], goals: [] }).includes("What’s in Nowment"));
});
