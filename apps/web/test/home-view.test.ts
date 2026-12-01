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
const thought = (id: number) => ({ id, title: `Thought ${id}`, content: "body", typeName: "Idea" }) as unknown as Thought;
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
const memory: MemoryItem = { kind: "journal", date: "2025-01-05", occurredOn: "2025-01-05", excerpt: "An old page", wordCount: 3 };
const model = (over = {}) => ({
  today, name: "Sam", greeting: "Good morning", startedToday: false,
  dashboard: dashboard(), memories: [memory], goals: [1, 2, 3, 4, 5, 6].map((id) => goal(id)), ...over
});
const render = (over = {}) => renderToStaticMarkup(createElement(HomeView, { m: model(over), editor: createElement("p", { id: "editor-slot" }, "EDITOR") }));
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

test("full account: today's page holds the editor, the facing page tells the week", () => {
  const html = render();
  assert.ok(html.includes('class="home-greeting">Good morning, Sam</h2>'));
  assert.ok(!html.includes("<h1"));
  assert.match(html, /aria-labelledby="home-today"[\s\S]*?id="editor-slot"/);
  assert.equal(count(html, /class="[^"]*\bprimary\b/g), 0);
  assert.ok(html.includes(weeklySummary(dashboardStats(activity, today))));
  assert.ok(html.includes("Write today to make it 3."));
  // The strip renders twice (phones above today's page, wider screens on the facing page); CSS shows one.
  assert.equal(count(html, /aria-label="[^"]*(?:\d+ words?|, not written)"/g), 14);
  assert.equal(count(html, /href="\/week"/g), 1);
  assert.ok(html.includes('href="/year/2026"'));
  assert.match(html, /href="\/memories"[^>]*>All memories/);
  assert.equal(count(html, /class="goal-meta"/g), 4);
  assert.equal(count(html, /class="pill status/g), 0);
  assert.ok(html.includes("Open wishlist"));
  assert.equal(count(html, /href="\/thoughts\/\d+"/g), 4);
  assert.match(html, /href="\/thoughts"[^>]*>See all/);
  // The heatmap and Life in weeks live on the year page now.
  assert.ok(!html.includes('class="life"') && !html.includes("heat-grid"));
  for (const section of ["journal", "memories", "wishlist", "thoughts"]) assert.ok(html.includes(`data-section="${section}"`), section);
  // The KPI band and the words-per-day chart left Home; their facts are sentences now.
  for (const gone of ["Days written", "Words, last 14 days", "Typical entry", "Words per day"]) assert.ok(!html.includes(gone), gone);
});

test("started today", () => {
  const html = render({ startedToday: true });
  assert.ok(html.includes("2 days in a row."));
  assert.ok(!html.includes("Write today"));
});

test("empty account", () => {
  const html = render({
    dashboard: dashboard({ activity: [], streak: { count: 0, endsOn: null }, month: { daysWritten: 0, wordsWritten: 0, elapsedDays: 5, completionPercent: 0 }, recentThoughts: [] }),
    memories: [], goals: []
  });
  assert.ok(html.includes("No pages in the last 7 days yet. Today’s page is open whenever you are."));
  assert.ok(html.includes("A fresh start is one line away."));
  assert.equal(count(html, /day-mark is-written/g), 0);
  assert.ok(html.includes("0 pages so far this year."));
  assert.match(html, /href="\/wishlist"[^>]*>Add a goal/);
  assert.match(html, /href="\/thoughts\/new"[^>]*>New thought/);
});

test("optional loads", () => {
  assert.ok(!render({ memories: null }).includes("On this day"));
  const goalsNull = render({ goals: null });
  assert.ok(goalsNull.includes(">Goals</h3>") && goalsNull.includes("Open wishlist"));
  assert.ok(!goalsNull.includes("Add a goal"));
});

test("long titles", () => {
  const title = "x".repeat(300);
  const html = render({ goals: [goal(1, { title })] });
  assert.match(html, new RegExp(`<a[^>]*href="/wishlist"[^>]*>(?:<span[^>]*>)?${title}<`));
});

test("On this day shows a thought memory by its title and links to it", () => {
  const thoughtMemory: MemoryItem = { kind: "thought", id: 901, occurredOn: "2025-01-05", createdAt: "2025-01-05T09:00:00.000Z", title: "Thought title", typeName: "Idea", excerpt: "bare excerpt" };
  const html = render({ memories: [thoughtMemory] });
  assert.ok(html.includes('href="/thoughts/901"'));
  assert.ok(html.includes("Thought title"));
  assert.ok(!html.includes("bare excerpt"));
});

test("day marks announce localised, pluralised word counts", () => {
  const html = render({ dashboard: dashboard({ activity: [row("2027-01-04", 1), row("2027-01-05", 1234)] }) });
  assert.ok(html.includes(", 1 word\""));
  assert.ok(html.includes(", 1,234 words\""));
});

test("AC-29 fresh Home has no welcome", () => {
  const html = render({
    dashboard: dashboard({ activity: [], streak: { count: 0, endsOn: null }, month: { daysWritten: 0, wordsWritten: 0, elapsedDays: 5, completionPercent: 0 }, recentThoughts: [] }),
    memories: [], goals: []
  });
  assert.ok(!html.includes("Welcome"));
});
