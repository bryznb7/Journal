import type { Page } from "@playwright/test";
import { dailyPrompt, localDateString } from "../lib/dates";
import { expect, restoreBackup, test } from "./journal";

const phoneWidth = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const savedStatus = (page: Page) => page.getByRole("status").filter({ hasText: /^\s*Saved\s*$/ }).first();
const journalLink = (page: Page) => page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: /^Journal/ });
const todayCell = (page: Page) => page.getByRole("list", { name: "Last 7 days" }).locator('a[aria-current="date"]');
const weekRegion = (page: Page) => page.getByRole("region", { name: "Last 7 days", exact: true });
const yearRegion = (page: Page) => page.getByRole("region", { name: "Your year", exact: true });
const pagesThisYear = async (page: Page) => Number((await yearRegion(page).innerText()).match(/([\d,]+) pages? so far this year/)![1].replace(/,/g, ""));

test.beforeEach(async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await restoreBackup(page.request);
});

test("each save of today updates Home and the Journal mark without another read", async ({ page }) => {
  await page.goto("about:blank");
  const reads: string[] = [];
  page.on("request", (request) => { if (request.method() === "GET" && new URL(request.url()).pathname.startsWith("/api/")) reads.push(new URL(request.url()).pathname); });
  await page.goto("/dashboard");
  const editor = page.locator("#journal-content");
  await expect(editor).toBeEnabled();
  await expect(weekRegion(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  const before = await pagesThisYear(page);
  await expect(weekRegion(page)).toContainText("No pages in the last 7 days yet.");
  await expect(todayCell(page)).toHaveAccessibleName(/, not written$/);
  await expect(journalLink(page)).toHaveAccessibleName(/today not written yet/);
  const loaded = reads.length;

  await editor.fill("Morning walk by the river.");
  await expect(savedStatus(page)).toBeVisible();
  await expect(todayCell(page)).toHaveAccessibleName(/, 5 words$/);
  await expect(weekRegion(page)).toContainText("You wrote on 1 of the last 7 days, 5 words in all");
  await expect(yearRegion(page)).toContainText(`${(before + 1).toLocaleString()} ${before + 1 === 1 ? "page" : "pages"} so far this year.`);
  await expect(journalLink(page)).toHaveAccessibleName("Journal");

  await editor.fill("Morning walk by the river, then tea.");
  await expect(todayCell(page)).toHaveAccessibleName(/, 7 words$/);
  await expect(weekRegion(page)).toContainText("7 words in all");

  await editor.fill(" \n ﻿\u0085 ");
  await expect(savedStatus(page)).toBeVisible();
  await expect(todayCell(page)).toHaveAccessibleName(/, not written$/);
  await expect(weekRegion(page)).toContainText("No pages in the last 7 days yet.");
  await expect(yearRegion(page)).toContainText(`${before.toLocaleString()} ${before === 1 ? "page" : "pages"} so far this year.`);
  await expect(journalLink(page)).toHaveAccessibleName(/today not written yet/);
  expect(reads.slice(loaded), "Home read nothing again after the saves").toEqual([]);
});

test("a Home load asks for each API path once", async ({ page }) => {
  await page.goto("about:blank");
  const reads: string[] = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/")) reads.push(`${request.method()} ${new URL(request.url()).pathname}`); });
  await page.goto("/dashboard");
  await expect(page.locator("#journal-content")).toBeEnabled();
  await expect(weekRegion(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  const repeated = reads.filter((read, index) => reads.indexOf(read) !== index);
  expect(repeated, `repeated reads in ${reads.join(", ")}`).toEqual([]);
  expect(reads).toContain(`GET /api/journal/${localDateString()}`);
});

test("a hard load paints the shell frame while the account check is pending", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let name = "";
  await page.route("**/api/auth/me", async (route) => {
    const response = await route.fetch();
    name = (await response.json()).name;
    await held;
    await route.fulfill({ response });
  });
  await page.goto("/dashboard");
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav.getByRole("link", { name: "Home" })).toBeVisible();
  await expect(nav.getByRole("link", { name: /^Journal/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nowment home" }).first()).toBeVisible();
  await expect(page.locator(".opening-status")).toHaveCount(0);
  await expect(page.getByRole("main")).toHaveAttribute("aria-busy", "true");
  expect(name).not.toBe("");
  expect(await page.locator("body").innerText()).not.toContain(name);
  await expect(page.locator("#journal-content")).toHaveCount(0);
  release();
  await expect(page.locator("#journal-content")).toBeEnabled();
  await expect(page.getByRole("main")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.getByRole("button", { name: `Account menu for ${name.split(/\s+/)[0]}` }).first()).toBeVisible();
});

test("an unavailable session check keeps the shell and never signs out", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 503, json: { error: { code: "session_unavailable", message: "Try again shortly." } } }));
  const path = `/journal/${localDateString()}`;
  await page.goto(path);
  const alert = page.getByRole("alert").filter({ hasText: "Unable to load your account." });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Home" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(path);
  await page.unroute("**/api/auth/me");
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator("#journal-content")).toBeEnabled();
  expect(new URL(page.url()).pathname).toBe(path);
});

test("signed-in hard loads keep their layout still", async ({ page }) => {
  await page.addInitScript(() => {
    const store = window as unknown as { __shift: number };
    store.__shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!entry.hadRecentInput) store.__shift += entry.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  const today = localDateString();
  const pages: [string, (page: Page) => Promise<void>][] = [
    ["/dashboard", (p) => expect(weekRegion(p)).toBeVisible()],
    [`/journal/${today}`, (p) => expect(p.locator("#journal-content")).toBeEnabled()],
    ["/journal/2026-09-02", (p) => expect(p.locator("#journal-content")).toBeEnabled()],
    ["/memories", (p) => expect(p.getByRole("heading", { level: 2, name: /^Nothing/ })).toBeVisible()],
    ["/week", (p) => expect(p.getByRole("region", { name: "Journal", exact: true })).toBeVisible()],
    [`/year/${today.slice(0, 4)}`, (p) => expect(p.getByRole("region", { name: /summary$/ })).toBeVisible()],
    ["/thoughts", (p) => expect(p.getByRole("heading", { level: 1, name: "Thoughts" })).toBeVisible()],
    ["/wishlist", (p) => expect(p.getByRole("heading", { level: 1, name: "Goals" })).toBeVisible()],
    ["/settings", (p) => expect(p.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible()]
  ];
  const shifts: Record<string, number> = {};
  for (const [path, ready] of pages) {
    await page.goto(path);
    await ready(page);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    shifts[path] = await page.evaluate(() => (window as unknown as { __shift: number }).__shift);
  }
  for (const [path, value] of Object.entries(shifts)) expect(value, `${path} layout shift ${JSON.stringify(shifts)}`).toBeLessThan(0.05);
});

test("signed-in pages preload no stylesheet they do not use", async ({ page }) => {
  for (const path of ["/dashboard", "/journal", "/thoughts", "/memories", "/settings"]) {
    await page.goto(path);
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    const unused = await page.evaluate(() => {
      const applied = new Set([...document.styleSheets].map((sheet) => sheet.href));
      return [...document.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="style"]')].map((link) => link.href).filter((href) => !applied.has(href));
    });
    expect(unused, `${path} preloads stylesheets it never applies`).toEqual([]);
  }
});

test("a full year asks for none of its written days until one is opened", async ({ page }) => {
  const days = Array.from({ length: 365 }, (_, index) => ({ date: new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10), words: 20 }));
  await page.route("**/api/review/year/2025", (route) => route.fulfill({ json: { year: 2025, daysWritten: 365, totalWords: 7300, longestEntry: null, busiestWeekday: null, longestStreak: null, days } }));
  await page.route("**/api/review/written-days", (route) => route.fulfill({ json: { dates: days.map((day) => day.date) } }));
  const asked = new Set<string>();
  page.on("request", (request) => { asked.add(new URL(request.url()).pathname); });
  await page.goto("/year/2025");
  const months = page.getByRole("region", { name: "Month by month" });
  await expect(months.getByRole("link", { name: /, 20 words$/ })).toHaveCount(365);
  await months.getByRole("link", { name: /^December/ }).scrollIntoViewIfNeeded();
  await expect.poll(() => asked.has("/journal/2025-12-01"), { message: "the month links are still fetched ahead" }).toBe(true);
  await page.waitForLoadState("networkidle");
  const fetchedAhead = days.map((day) => day.date).filter((date) => !date.endsWith("-01") && asked.has(`/journal/${date}`));
  expect(fetchedAhead, "written days fetched before a click").toEqual([]);
  const day = months.locator('a[href="/journal/2025-12-10"]');
  if (phoneWidth(page)) await day.press("Enter");
  else await day.click();
  await expect(page).toHaveURL(/\/journal\/2025-12-10$/);
  await expect(page.locator("#journal-content")).toBeEnabled();
});

test("the first-run welcome leaves six ruled lines and Start writing hands the leaf the caret", async ({ page }) => {
  await page.route("**/api/journal/status", (route) => route.fulfill({ json: { hasEntries: false } }));
  const today = localDateString();
  await page.goto(`/journal/${today}`);
  const welcome = page.getByRole("region", { name: "Welcome to Nowment" });
  await expect(welcome).toBeVisible();
  const longest = [...new Set(Array.from({ length: 100 }, (_, offset) => dailyPrompt(today, offset)))].reduce((a, b) => (b.length > a.length ? b : a));
  const question = page.getByRole("region", { name: "Today’s question" });
  const prompt = question.locator("p[aria-live]");
  for (let step = 0; step < 100; step++) {
    const shown = (await prompt.textContent()) ?? "";
    if (shown === longest) break;
    await question.getByRole("button", { name: "Another question" }).click();
    await expect(prompt).not.toHaveText(shown);
  }
  await expect(prompt).toHaveText(longest);
  const editor = page.locator("#journal-content");
  await expect(editor).toBeEnabled();
  const layout = await editor.evaluate((field) => {
    const box = field.getBoundingClientRect();
    const leaf = field.closest("article")!;
    const foot = leaf.querySelector("footer")!.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(field).lineHeight);
    const above = [...leaf.children].filter((child) => child.getBoundingClientRect().bottom <= box.top + 1)
      .map((child) => `${child.tagName.toLowerCase()}.${String(child.className).split(" ")[0]}:${Math.round(child.getBoundingClientRect().height)}`);
    const question = leaf.querySelector<HTMLElement>("p[aria-live]");
    return { lines: Math.floor((Math.min(foot.top, innerHeight) - box.top) / lineHeight), editorTop: Math.round(box.top), footTop: Math.round(foot.top), innerHeight, lineHeight, leafTop: Math.round(leaf.getBoundingClientRect().top), above,
      innerWidth, clientWidth: document.documentElement.clientWidth, questionWidth: question?.clientWidth, questionHeight: question?.clientHeight, questionFont: question ? getComputedStyle(question).font : "" };
  });
  expect(layout.lines, `ruled lines visible above the leaf foot ${JSON.stringify(layout)}`).toBeGreaterThanOrEqual(6);
  await expect(welcome.getByRole("button")).toHaveCount(1);
  await welcome.getByRole("button", { name: "Start writing" }).click();
  await expect(welcome).toHaveCount(0);
  await expect(editor).toBeFocused();
  await page.reload();
  await expect(page.locator("#journal-content")).toBeEnabled();
  await expect(page.getByText("Today’s question")).toBeVisible();
  await expect(page.getByRole("region", { name: "Welcome to Nowment" })).toHaveCount(0);
  if (phoneWidth(page)) await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
});
