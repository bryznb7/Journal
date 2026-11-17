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
  today, name: "Sam", greeting: "Good morning", prompt: "What made you smile?", startedToday: false, onNewPrompt: () => {},
  dashboard: dashboard(), memories: [memory], goals: [1, 2, 3, 4, 5, 6].map((id) => goal(id)), ...over
});
const render = (over = {}) => renderToStaticMarkup(createElement(HomeView, { m: model(over) }));
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

test("full account", () => {
  const html = render();
  assert.ok(html.includes('<p class="home-greeting">Good morning, Sam</p>'));
  assert.ok(!html.includes("<h1"));
  const prompt = /<section[^>]*aria-label="Today’s prompt"[\s\S]*?<\/section>/.exec(html)?.[0] ?? assert.fail("prompt region");
  assert.match(prompt, /<p class="[^"]*\bprompt-text\b/);
  assert.ok(prompt.includes("What made you smile?"));
  assert.equal(count(html, /class="[^"]*\bprimary\b/g), 1);
  assert.match(prompt, /href="\/journal\/2027-01-05"[^>]*>Start today’s entry</);
  assert.ok(prompt.includes(">Different prompt</button>"));
  assert.match(prompt, /href="\/thoughts\/new"[^>]*>[\s\S]*Capture a thought/);
  assert.ok(html.includes(weeklySummary(dashboardStats(activity, today))));
  assert.equal(count(html, /aria-label="[^"]*(?:\d+ words|, not written)"/g), 7);
  assert.equal(count(html, /href="\/week"/g), 2);
  assert.ok(html.includes('href="/year/2026"'));
  const glance = /aria-label="At a glance"[\s\S]*?<\/section>/.exec(html)?.[0] ?? assert.fail("glance");
  for (const label of ["Days written", "Words, last 14 days", "Typical entry", "Entries this year"]) assert.ok(glance.includes(label), label);
  assert.match(html, /aria-labelledby="[^"]+"/);
  assert.match(html, /href="\/memories"[^>]*>All memories/);
  assert.equal(count(html, /class="pill status/g), 4);
  assert.ok(html.includes("7 active · 2 completed"));
  assert.ok(html.includes("Open wishlist"));
  assert.equal(count(html, /href="\/thoughts\/\d+"/g), 4);
  assert.match(html, /href="\/thoughts"[^>]*>See all/);
  assert.ok(html.includes('class="life"'));
});

test("started today", () => {
  const html = render({ startedToday: true });
  assert.ok(html.includes("Keep writing"));
  assert.ok(html.includes("What made you smile?"));
  assert.ok(!html.includes("Different prompt"));
});

test("empty account", () => {
  const html = render({
    dashboard: dashboard({ activity: [], streak: { count: 0, endsOn: null }, month: { daysWritten: 0, wordsWritten: 0, elapsedDays: 5, completionPercent: 0 }, recentThoughts: [] }),
    memories: [], goals: []
  });
  assert.ok(html.includes("A fresh page is waiting"));
  assert.ok(html.includes("No pages in the last 7 days yet. Today’s prompt is below."));
  assert.ok(html.includes("A fresh start is one line away."));
  assert.equal(count(html, /dx-day is-written/g), 0);
  assert.match(html, /Days written[\s\S]*?0<small> of 5<\/small>/);
  assert.match(html, /Typical entry<\/p><p class="dx-value">—<\/p>/);
  assert.ok(html.includes("Write a few entries to see a pattern"));
  assert.match(html, /href="\/wishlist"[^>]*>Add a goal/);
});

test("optional loads", () => {
  assert.ok(!render({ memories: null }).includes("On this day"));
  const goalsNull = render({ goals: null });
  assert.ok(goalsNull.includes("Goals in progress") && goalsNull.includes("Open wishlist"));
  assert.ok(!goalsNull.includes("Add a goal"));
  const noBirth = render({ dashboard: dashboard({ birthDate: null }) });
  assert.ok(noBirth.includes("Add your birth date in "));
  assert.match(noBirth, /href="\/settings"[^>]*>Settings<\/a> to see your life in weeks\./);
  assert.ok(!noBirth.includes('class="life"'));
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

test("Typical entry names the clear best weekday", () => {
  // 2027-01-06 and 2026-12-30 are Wednesdays; every other weekday has at most one entry.
  const busy = [row("2026-12-28", 80), row("2026-12-30", 90), row("2027-01-01", 70), row("2027-01-06", 60)];
  const html = renderToStaticMarkup(createElement(HomeView, { m: model({ today: "2027-01-06", dashboard: dashboard({ activity: busy }) }) }));
  assert.ok(html.includes("You write most on Wednesdays"));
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
  assert.ok(html.includes("A fresh page is waiting"));
  assert.ok(!html.includes("Welcome"));
});
