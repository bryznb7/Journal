import { type Page, type Request, type Route } from "@playwright/test";
import { localDateString } from "../lib/dates";
import { expect, openSealed, readDay, restoreBackup, test } from "./journal";

const DAY = "2026-09-02";
const editor = (page: Page) => page.getByRole("textbox", { name: "What’s on your mind today?" });
const otherDeviceNote = (page: Page) => page.getByRole("status").filter({ hasText: "This day was also edited on another device or tab." });
const isSave = (request: Request, date: string) => request.method() === "PUT" && new URL(request.url()).pathname === `/api/journal/${date}`;
const draftOf = (page: Page, date: string) => page.evaluate((end) => Object.keys(localStorage).filter((key) => key.endsWith(end) || key.endsWith(`${end}:base`)), `:journal:${date}`);

async function openDay(page: Page, date: string) {
  await page.goto(`/journal/${date}`);
  await expect(editor(page)).toBeEnabled();
}

async function holdSaves(page: Page, date: string, answer: (route: Route) => Promise<void> = (route) => route.continue()) {
  const held: Route[] = [];
  const bases: string[] = [];
  await page.route(`**/api/journal/${date}`, async (route) => {
    if (!isSave(route.request(), date)) return route.continue();
    bases.push(JSON.parse(route.request().postData() ?? "{}").base);
    held.push(route);
  });
  return { bases, count: () => held.length, release: (index: number) => answer(held[index]) };
}

test.beforeEach(async ({ page }) => { await restoreBackup(page.request); });

test("the last words typed before leaving a day are sent at once", async ({ page }) => {
  await openDay(page, DAY);
  await editor(page).pressSequentially(" and the last words");
  const typed = await editor(page).inputValue();
  const sent = page.waitForRequest((request) => isSave(request, DAY), { timeout: 5000 });
  await page.getByRole("link", { name: /^Previous day/ }).click();
  await sent;
  await expect(page).toHaveURL(/2026-09-01$/);
  await expect.poll(() => readDay(page.request, DAY)).toBe(typed);
  await expect.poll(() => draftOf(page, DAY)).toEqual([]);
});

test("words typed during a slow save follow it after the day is left, as the same device", async ({ page }) => {
  await openDay(page, DAY);
  const saves = await holdSaves(page, DAY);
  await editor(page).fill("First words");
  await expect.poll(saves.count).toBe(1);
  await editor(page).fill("First words and more");
  await page.getByRole("link", { name: /^Previous day/ }).click();
  await expect(page).toHaveURL(/2026-09-01$/);
  await expect(editor(page)).toBeEnabled();
  const landed = page.waitForResponse((response) => isSave(response.request(), DAY));
  await saves.release(0);
  const first = await (await landed).json();
  await expect.poll(saves.count).toBe(2);
  expect(saves.bases[1]).toBe(first.updatedAt);
  await saves.release(1);
  await expect.poll(() => readDay(page.request, DAY)).toBe("First words and more");
  await expect.poll(() => draftOf(page, DAY)).toEqual([]);
  await expect(otherDeviceNote(page)).toHaveCount(0);
});

test("coming back while the last words are still on their way shows them, with no notice", async ({ page }) => {
  await openDay(page, DAY);
  const saves = await holdSaves(page, DAY);
  await editor(page).fill("Left in a hurry");
  await page.getByRole("link", { name: /^Previous day/ }).click();
  await expect(page).toHaveURL(/2026-09-01$/);
  await expect.poll(saves.count).toBe(1);
  await page.getByRole("link", { name: /^Next day/ }).click();
  await expect(page).toHaveURL(/2026-09-02$/);
  await page.waitForTimeout(500);
  await saves.release(0);
  await expect(editor(page)).toBeEnabled();
  await expect(editor(page)).toHaveValue("Left in a hurry");
  await expect(otherDeviceNote(page)).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "unsaved text" })).toHaveCount(0);
  expect(await readDay(page.request, DAY)).toBe("Left in a hurry");
});

test("writing on Home and opening the journal at once keeps every word", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(editor(page)).toBeEnabled();
  const text = `Home words ${Date.now()}`;
  await editor(page).fill(text);
  await page.getByRole("navigation").getByRole("link", { name: "Journal", exact: true }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/journal\//);
  await expect(editor(page)).toBeEnabled();
  await expect(editor(page)).toHaveValue(text);
  await expect(otherDeviceNote(page)).toHaveCount(0);
  await expect.poll(() => readDay(page.request, localDateString())).toBe(text);
});

test("leaving without a connection keeps the words on the device, and the day saves them when it opens again", async ({ page }) => {
  await openDay(page, DAY);
  await page.route(`**/api/journal/${DAY}`, (route) => isSave(route.request(), DAY) ? route.abort("connectionreset") : route.continue());
  await editor(page).fill("Typed as the connection dropped");
  await page.getByRole("link", { name: /^Previous day/ }).click();
  await expect(page).toHaveURL(/2026-09-01$/);
  await expect(editor(page)).toBeEnabled();
  expect((await draftOf(page, DAY)).length).toBe(2);
  await page.unroute(`**/api/journal/${DAY}`);
  await openDay(page, DAY);
  await expect(editor(page)).toHaveValue("Typed as the connection dropped");
  await expect.poll(() => readDay(page.request, DAY)).toBe("Typed as the connection dropped");
  await expect(otherDeviceNote(page)).toHaveCount(0);
});

test("switching to another app sends the last words without waiting", async ({ page }) => {
  await openDay(page, DAY);
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await editor(page).fill("Then the phone went away");
  const sent = page.waitForRequest((request) => isSave(request, DAY), { timeout: 5000 });
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const body = JSON.parse((await sent).postData() ?? "{}");
  expect(await openSealed("journal", body.content, DAY)).toBe("Then the phone went away");
});

test("the last words of a thought are sent when it is left at once", async ({ page }) => {
  await page.goto("/thoughts");
  await page.locator("a[href^='/thoughts/']").filter({ hasNotText: "New" }).first().click();
  await expect(page).toHaveURL(/\/thoughts\/\d+/);
  const body = page.locator("#main-content textarea").filter({ visible: true }).last();
  await expect(body).toBeEnabled();
  const text = `Thought words ${Date.now()}`;
  await body.fill(text);
  const sent = page.waitForResponse((response) => response.request().method() === "PUT" && /\/api\/thoughts\/\d+$/.test(response.url()), { timeout: 5000 });
  await page.getByRole("link", { name: "Home" }).filter({ visible: true }).first().click();
  expect((await sent).ok()).toBe(true);
  await expect(page).toHaveURL(/dashboard/);
});

test("a new thought left at once is saved once and leaves nothing on the device", async ({ page }) => {
  let posts = 0;
  page.on("request", (request) => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/thoughts") posts++; });
  await page.goto("/thoughts/new");
  const body = page.locator("#main-content textarea").filter({ visible: true }).last();
  await expect(body).toBeEnabled();
  await body.fill(`New thought ${Date.now()}`);
  await page.getByRole("link", { name: "Home" }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/dashboard/);
  await expect.poll(() => posts).toBe(1);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":thought:")))).toEqual([]);
  await expect(page.getByText("Unsaved writing on this device")).toHaveCount(0);
});
