import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page, Request, Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { addDays } from "../lib/activity";
import { localDateString } from "../lib/dates";
import { reviewYear } from "../lib/dashboard-stats";
import { otherDaysBefore } from "../lib/memories";
import { goalEndsOn } from "../lib/wishlist";
import backup from "./fixtures/nowment-backup.json";
import { authSecret, expect, openSealed, restoreBackup, saveDay, sealMemories, sealWishes, test, trustDevice, writeHeaders } from "./journal";
import { daysDuring, oneOf, pathDay } from "./today";

const JOURNAL_PROMPT = "What’s on your mind today?";
const OFFLINE = "Can't reach Nowment. Kept on this device, will retry";
const CONFLICT = "This device has unsaved text from before the latest saved version.";
const STALE_BASE = "2000-01-01T00:00:00Z";
const userIdOf = async (page: Page): Promise<string> => (await (await page.request.get("/api/auth/me")).json()).id;
const seed = (page: Page, entries: Record<string, string>) => page.evaluate((e) => { for (const [k, v] of Object.entries(e)) localStorage.setItem(k, v); }, entries);
const savedStatus = (page: Page) => page.getByRole("status").filter({ hasText: /^\s*Saved\s*$/ }).first();
const fits = async (page: Page, at: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${at} horizontal overflow`).toBe(true);
const phoneWidth = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const openThisDay = async (page: Page) => { if (phoneWidth(page)) await page.locator("summary", { hasText: "This day" }).click(); };
const openRow = async (page: Page, title: string) => {
  const toggle = page.getByRole("button", { name: `Actions for ${title}`, exact: true });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
};
const showPane = (page: Page, key: string) => page.evaluate((k) => { location.hash = k; }, key);
const settingsPut = (request: Request) => request.url().endsWith("/api/settings") && request.method() === "PUT";

test.beforeEach(async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await restoreBackup(page.request);
});

test("shell, search, account, and mobile navigation", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main-content");
  const dashboardLink = page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Home" });
  await expect(dashboardLink).toHaveAttribute("aria-current", "page");
  const openAccountMenu = async () => {
    await page.getByRole("button", { name: /^Account menu for / }).click();
  };
  await openAccountMenu();
  const signOut = page.getByRole("button", { name: "Sign out" });
  await expect(signOut).toBeVisible();
  expect(await signOut.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("link", { name: "Account settings" })).toHaveCount(0);
  await page.getByRole("region", { name: "Account", exact: true }).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", level: 1, exact: true })).toBeVisible();
  await page.goto("/account#security");
  await expect(page).toHaveURL(/\/settings#security$/);
  await expect(page.getByRole("heading", { name: "Security", level: 2, exact: true })).toBeVisible();
  await page.goto("/dashboard");
  await openAccountMenu();
  const stored = page.waitForResponse((response) => settingsPut(response.request()) && response.ok());
  await page.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await stored;
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const trigger = page.getByRole("button", { name: "Search your journal" });
  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search your journal" });
  const results = page.getByRole("dialog", { name: "Search" });
  await search.fill("Synthetic");
  for (const group of ["Journal entries", "Thoughts", "Goals"]) await expect(results.getByRole("listbox", { name: "Results" }).getByText(group, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(results).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await search.fill("Synthetic");
  await expect(results.getByText("Journal entries", { exact: true })).toBeVisible();
  await search.press("Enter");
  await expect(page).toHaveURL(/\/journal\/2026-09-02$/);

  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav.getByRole("link")).toHaveCount(5);
  await nav.getByRole("link", { name: "Thoughts", exact: true }).click();
  await expect(page).toHaveURL(/\/thoughts$/);
  await expect(nav.getByRole("link", { name: "Thoughts", exact: true })).toHaveAttribute("aria-current", "page");
  const account = page.getByRole("button", { name: /^Account menu for / });
  await account.click();
  await expect(account).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await expect(account).toHaveAttribute("aria-expanded", "false");
});

test("a theme picked just before a reload is still stored", async ({ page }) => {
  await page.route("**/api/settings", async (route) => {
    if (settingsPut(route.request())) await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /^Account menu for / }).click();
  const sent = page.waitForRequest(settingsPut);
  await page.getByRole("radio", { name: "Light" }).click();
  await sent;
  await page.reload();
  await page.getByRole("button", { name: /^Account menu for / }).click();
  await expect(page.getByRole("radio", { name: "Light" })).toBeEnabled();
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).appearanceMode).toBe("light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("a second theme picked before the first is saved survives a reload", async ({ page }) => {
  await page.goto("/settings#appearance");
  await expect(page.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Light", exact: true })).toBeEnabled();
  const loaded = page.waitForEvent("load");
  await page.evaluate(() => {
    for (const mode of ["light", "system"]) document.querySelector<HTMLInputElement>(`input[name="appearance-mode"][value="${mode}"]`)!.click();
    location.reload();
  });
  await loaded;
  await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).appearanceMode).toBe("system");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
});

test("journal draft recovery and thought create then update", async ({ context, page }) => {
  await page.goto("/journal/2026-09-02");
  const phone = phoneWidth(page);
  if (phone) await page.locator("summary", { hasText: "Month" }).click();
  const calendar = page.getByRole("group", { name: "Journal dates for 2026-09" });
  await expect(calendar.getByRole("link", { name: /^Wednesday 2 September( 2026)?, journal entry$/ })).toBeVisible();
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("group", { name: "Journal dates for 2026-08" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  expect(await page.locator('nav[aria-label="Days"] :is(a, button, summary), [role=group][aria-label^="Journal dates"] a').evaluateAll(
    (elements) => elements.filter((element) => element.getBoundingClientRect().width > 0).every((element) => element.getBoundingClientRect().height >= 44)
  )).toBe(true);
  await page.keyboard.press("Escape");
  if (phone) await expect(calendar).toBeHidden();
  else {
    await expect(calendar).toBeVisible();
    await page.locator("summary", { hasText: "Choose a date" }).click();
    await expect(page.getByLabel("Date", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Go to date" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Go to date" })).toBeHidden();
  }
  if (page.viewportSize()?.width === 390) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }

  let writes = 0;
  await context.route("**/api/journal/2026-09-02", async (route) => {
    if (route.request().method() === "PUT") { writes++; await route.fulfill({ status: 500, json: {} }); }
    else await route.continue();
  });
  const notSaved = (on: Page) => on.getByRole("status").filter({ hasText: "Not saved" }).first();
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await editor.fill("Synthetic recovered draft");
  expect(await page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  })).toBe(true);
  await page.waitForTimeout(300);
  expect(writes).toBe(0);
  await expect(notSaved(page)).toBeVisible();
  expect(writes).toBe(1);
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto("/journal/2026-09-02");
  await expect(reopened.getByRole("textbox", { name: JOURNAL_PROMPT })).toHaveValue("Synthetic recovered draft");
  await expect(notSaved(reopened)).toBeVisible();
  expect(writes).toBe(2);
  await context.unrouteAll();
  await reopened.getByRole("button", { name: "Retry save" }).click();
  await expect(savedStatus(reopened)).toBeVisible();

  await reopened.goto("/thoughts/new");
  await reopened.getByRole("textbox", { name: "Title (optional)" }).fill("New synthetic thought");
  await reopened.getByRole("textbox", { name: "Thought", exact: true }).fill("First synthetic version");
  await expect(reopened).toHaveURL(/\/thoughts\/\d+$/);
  const createdURL = reopened.url();
  const updated = reopened.waitForResponse((response) => /\/api\/thoughts\/\d+$/.test(response.url()) && response.request().method() === "PUT" && response.ok());
  await reopened.getByRole("textbox", { name: "Thought", exact: true }).fill("Second synthetic version");
  await updated;
  await expect(reopened).toHaveURL(createdURL);
  await reopened.reload();
  await expect(reopened.getByRole("textbox", { name: "Thought", exact: true })).toHaveValue("Second synthetic version");
});

test("a reload after an uncertain new-thought POST sends no second POST", async ({ page }) => {
  const key = `nowment:${await userIdOf(page)}:thought:new`;
  await page.goto("/thoughts/new");
  await seed(page, { [key]: JSON.stringify({ typeId: null, title: null, content: "Synthetic uncertain thought" }), [`${key}:created`]: "sending" });
  let posts = 0;
  await page.route("**/api/thoughts", (route) => { if (route.request().method() === "POST") posts++; return route.continue(); });
  await page.goto("/thoughts/new");
  await expect(page.getByRole("textbox", { name: "Thought", exact: true })).toHaveValue("Synthetic uncertain thought");
  await expect(page.getByRole("status").filter({ hasText: "Not saved" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry save" })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(posts).toBe(0);
});

test("offline autosave retries on reconnect", async ({ context, page }) => {
  await page.goto("/journal/2026-09-02");
  const key = `nowment:${await userIdOf(page)}:journal:2026-09-02`;
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await expect(editor).toBeEnabled();
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await context.setOffline(true);
  await editor.fill("Synthetic offline draft");
  await page.clock.runFor(700);
  await expect(page.getByRole("status").filter({ hasText: OFFLINE })).toBeVisible();
  await expect(page.locator("#status")).toHaveText("");
  await context.setOffline(false);
  await expect(savedStatus(page)).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
});

test("autosave lands within seconds of the server's return, with no reconnect event", async ({ page }) => {
  await page.goto("/journal/2026-09-02");
  const key = `nowment:${await userIdOf(page)}:journal:2026-09-02`;
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await expect(editor).toBeEnabled();
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  let tries = 0;
  await page.route("**/api/**", (route) => { tries++; return route.fulfill({ status: 502 }); });
  await editor.fill("Synthetic draft while the server is away");
  await page.clock.runFor(700);
  await expect(page.getByRole("status").filter({ hasText: OFFLINE })).toBeVisible();
  for (let i = 0; i < 6; i++) {
    const before = tries;
    await expect.poll(async () => { await page.clock.runFor(1000); return tries; }, { timeout: 15_000, intervals: [50] }).toBeGreaterThan(before);
  }
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe("Synthetic draft while the server is away");
  await page.unroute("**/api/**");
  let seconds = 0;
  await expect.poll(async () => {
    if (seconds < 8) { seconds++; await page.clock.runFor(1000); }
    return page.evaluate((k) => localStorage.getItem(k), key);
  }, { timeout: 15_000, intervals: [100] }).toBeNull();
  await expect(savedStatus(page)).toBeVisible();
});

test("stale draft shows a conflict and sends nothing until the user chooses", async ({ page }) => {
  await page.goto("/dashboard");
  const key = `nowment:${await userIdOf(page)}:journal:2026-09-02`;
  const stale = { [key]: "device text", [`${key}:base`]: STALE_BASE };
  const puts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/journal/2026-09-02") puts.push(request.postData() ?? "");
  });
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  const conflict = page.getByRole("alert").filter({ hasText: CONFLICT });
  const keys = () => page.evaluate((k) => [localStorage.getItem(k), localStorage.getItem(`${k}:base`)], key);

  await seed(page, stale);
  await page.goto("/journal/2026-09-02");
  await expect(conflict).toContainText("device text");
  await expect(editor).toBeDisabled();
  await expect(editor).toHaveValue(backup.dailyEntries[0].content);
  expect(puts).toEqual([]);
  await conflict.getByRole("button", { name: "Keep saved version" }).click();
  await expect(conflict).toHaveCount(0);
  await expect(editor).toBeEnabled();
  expect(await keys()).toEqual([null, null]);
  expect(puts).toEqual([]);

  await page.goto("/dashboard");
  await seed(page, stale);
  await page.goto("/journal/2026-09-02");
  await expect(conflict).toContainText("The saved version will stay in Version history.");
  await conflict.getByRole("button", { name: "Use this device's text" }).click();
  await expect(savedStatus(page)).toBeVisible();
  expect(await Promise.all(puts.map((body) => openSealed("journal", JSON.parse(body).content, "2026-09-02")))).toEqual(["device text"]);
  expect(JSON.parse(puts[0]).snapshot).toBe(true);
  await expect(editor).toHaveValue("device text");
});

const otherDeviceNote = (page: Page) => page.getByRole("status").filter({ hasText: "This day was also edited on another device or tab." });
const historyDialog = (page: Page) => page.getByRole("dialog", { name: "Version history" });
const versionsSummary = (page: Page) => page.locator("summary", { hasText: "Version history" });
const openHistory = async (page: Page) => {
  if (phoneWidth(page)) return page.getByRole("button", { name: "History", exact: true }).click();
  const summary = versionsSummary(page);
  if (!(await summary.evaluate((element) => (element.parentElement as HTMLDetailsElement).open))) await summary.click();
  await page.getByRole("button", { name: /^Preview the version from / }).first().click();
};
const otherDevice = async (page: Page, date: string) => {
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await page.goto(`/journal/${date}`);
  await editor.fill("Synthetic first version");
  await expect(savedStatus(page)).toBeVisible();
  const response = await saveDay(page.request, date, "Synthetic other device");
  expect(response.ok(), `Other-device save failed with HTTP ${response.status()}`).toBeTruthy();
  await editor.fill("Synthetic this device");
  await expect(otherDeviceNote(page)).toBeVisible();
};

test("version history lists previews, opens one full text at a time, restores and reopens", async ({ page }) => {
  const fullLists: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "GET" && /^\/api\/journal\/versions\/[^/]+$/.test(new URL(request.url()).pathname)) fullLists.push(request.url());
  });
  await otherDevice(page, "2026-09-05");
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  const dialog = historyDialog(page);
  await otherDeviceNote(page).getByRole("button", { name: "View" }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await expect(dialog.locator("pre")).toHaveText("Synthetic other device");
  await expect(dialog.getByRole("listitem").nth(1)).toContainText("Synthetic first version");
  await dialog.getByRole("button", { name: /^Show version 2 of 2/ }).click();
  await expect(dialog.locator("pre")).toHaveText("Synthetic first version");
  await expect(dialog.getByRole("listitem").first()).toContainText("Synthetic other device");
  await dialog.getByRole("button", { name: /^Show version 1 of 2/ }).click();
  await expect(dialog.locator("pre")).toHaveText("Synthetic other device");
  await dialog.getByRole("listitem").filter({ hasText: "Synthetic other device" }).getByRole("button", { name: /^Restore version/ }).click();
  await page.getByRole("dialog", { name: "Go back to this version?" }).getByRole("button", { name: "Restore", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(editor).toHaveValue("Synthetic other device");
  await expect(savedStatus(page)).toBeVisible();
  await expect(editor).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Version restored" })).toBeVisible();
  await openHistory(page);
  await expect(dialog.locator("pre")).toHaveText("Synthetic this device");
  expect(fullLists).toEqual([]);
});

test("load the other text and dismiss", async ({ page }) => {
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await otherDevice(page, "2026-09-06");
  await otherDeviceNote(page).getByRole("button", { name: "Load the other text" }).click();
  await expect(editor).toHaveValue("Synthetic other device");
  await expect(otherDeviceNote(page)).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Go back to this version?" })).toHaveCount(0);

  await otherDevice(page, "2026-09-07");
  await otherDeviceNote(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(otherDeviceNote(page)).toBeHidden();
  await expect(editor).toHaveValue("Synthetic this device");
});

test("version history fits the phone width", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "checks the 390 px layout");
  await otherDevice(page, "2026-09-05");
  await fits(page, "other-device note");
  await otherDeviceNote(page).getByRole("button", { name: "View" }).click();
  await expect(historyDialog(page).getByRole("listitem")).toHaveCount(2);
  await expect(historyDialog(page).locator("pre")).toHaveCount(1);
  await fits(page, "version history dialog");
});

test("restore waits for a saved day and load errors offer retry", async ({ page }) => {
  await otherDevice(page, "2026-09-05");
  const dialog = historyDialog(page);
  await page.route("**/api/journal/2026-09-05", (route) => route.request().method() === "PUT"
    ? route.fulfill({ status: 500, json: { error: { code: "x", message: "x" } } })
    : route.continue());
  await page.getByRole("textbox", { name: JOURNAL_PROMPT }).fill("Synthetic pending");
  await expect(page.getByRole("status").filter({ hasText: "Not saved" }).first()).toBeVisible();

  await openHistory(page);
  const restores = dialog.getByRole("button", { name: /^Restore version/ });
  await expect(dialog.locator("pre")).toHaveText("Synthetic other device");
  await expect(restores).toHaveCount(1);
  await expect(restores).toBeDisabled();
  await expect(dialog.getByText("Restore is available once this day's text is saved.")).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();

  await page.route("**/api/journal/versions/**", (route) => route.fulfill({ status: 500, json: { error: { code: "x", message: "x" } } }));
  await openHistory(page);
  const failed = dialog.getByRole("alert").filter({ hasText: "Unable to load versions." });
  await expect(failed).toBeVisible();
  await page.unroute("**/api/journal/versions/**");
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.locator("pre")).toHaveText("Synthetic other device");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();

  const oneVersion = /\/api\/journal\/versions\/2026-09-05\/\d+$/;
  await page.route(oneVersion, (route) => route.fulfill({ status: 500, json: { error: { code: "x", message: "x" } } }));
  await openHistory(page);
  const textFailed = dialog.getByRole("alert").filter({ hasText: "Unable to load this version." });
  await expect(textFailed).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: /^Copy version 1 of 2/ })).toBeDisabled();
  await page.unroute(oneVersion);
  await textFailed.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.getByRole("button", { name: /^Show version 1 of 2/ })).toBeFocused();
  await expect(dialog.locator("pre")).toHaveText("Synthetic other device");
});

test("copy and delete history", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await otherDevice(page, "2026-09-05");
  const dialog = historyDialog(page);
  const empty = dialog.getByText("No earlier versions yet.");
  await openHistory(page);
  await dialog.getByRole("button", { name: /^Copy version 1 of 2/ }).click();
  await expect(dialog.getByText("Copied.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Synthetic other device");

  await dialog.getByRole("button", { name: "Delete history for this day" }).click();
  await page.getByRole("dialog", { name: "Delete earlier versions?" }).getByRole("button", { name: "Delete history", exact: true }).click();
  await expect(empty).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  if (phoneWidth(page)) {
    await openHistory(page);
    await expect(empty).toBeVisible();
  } else await expect(versionsSummary(page)).toContainText("None yet");
});

test("the word count and save status stay in view while writing on a phone", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "checks the phone layout");
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/journal/2026-09-02");
  await page.getByRole("textbox", { name: JOURNAL_PROMPT }).fill(Array.from({ length: 8 }, (_, i) => `Synthetic paragraph ${i + 1} about the day.`).join("\n\n"));
  await expect(savedStatus(page)).toBeInViewport();
  await expect(page.getByText(/^\d+ words?$/)).toBeInViewport();
});

test("offline, conflict and unsaved writing notices fit the phone width on a journal day", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "checks the 390 px layout");
  await page.goto("/dashboard");
  const prefix = `nowment:${await userIdOf(page)}:journal:`;
  await seed(page, { [`${prefix}2026-09-01`]: "Synthetic earlier draft", [`${prefix}2026-09-02`]: "device text", [`${prefix}2026-09-02:base`]: STALE_BASE });
  const shellNotice = page.getByRole("status").filter({ hasText: "Unsaved writing on this device:" });
  const offlineLabel = page.getByRole("status").filter({ hasText: OFFLINE });

  await page.goto("/journal/2026-09-02");
  const conflict = page.getByRole("alert").filter({ hasText: CONFLICT });
  await expect(conflict).toBeVisible();
  await expect(shellNotice).toBeVisible();
  await fits(page, "journal conflict");
  await conflict.getByRole("button", { name: "Use this device's text" }).click();
  await expect(savedStatus(page)).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("textbox", { name: JOURNAL_PROMPT }).fill("Synthetic offline phone draft");
  await expect(offlineLabel).toBeVisible();
  await expect(shellNotice).toBeVisible();
  await fits(page, "journal offline");
  await context.setOffline(false);
  await expect(savedStatus(page)).toBeVisible();
});

test("offline and unsaved writing notices fit the phone width on a new thought", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "checks the 390 px layout");
  await page.goto("/dashboard");
  await seed(page, { [`nowment:${await userIdOf(page)}:journal:2026-09-01`]: "Synthetic earlier draft" });
  const shellNotice = page.getByRole("status").filter({ hasText: "Unsaved writing on this device:" });
  const offlineLabel = page.getByRole("status").filter({ hasText: OFFLINE });
  const thought = page.getByRole("textbox", { name: "Thought", exact: true });

  await page.goto("/thoughts/new");
  await expect(thought).toBeEnabled();
  await expect(shellNotice).toBeVisible();
  await fits(page, "new thought");
  await context.setOffline(true);
  await thought.fill("Synthetic offline phone thought");
  await expect(offlineLabel).toBeVisible();
  await expect(shellNotice).toBeVisible();
  await fits(page, "new thought offline");
});

test("journal day lists that day's thoughts", async ({ page }) => {
  await page.goto("/thoughts/new");
  await page.getByRole("textbox", { name: "Title (optional)" }).fill("Day list synthetic thought");
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill("Captured for the day list");
  await expect(page).toHaveURL(/\/thoughts\/\d+$/);
  const id = page.url().match(/\/thoughts\/(\d+)$/)![1];

  const today = localDateString();
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = localDateString(yesterdayDate);
  const isDayThoughts = (response: { url(): string }) => response.url().includes("/api/thoughts?from=");

  await page.goto(`/journal/${today}`);
  await openThisDay(page);
  await expect(page.getByRole("heading", { level: 3, name: "Thoughts", exact: true })).toBeVisible();
  await expect(page.locator(`a[href="/thoughts/${id}"]`).filter({ visible: true })).toHaveCount(1);

  const loaded = page.waitForResponse(isDayThoughts);
  await page.goto(`/journal/${yesterday}`);
  await loaded;
  await openThisDay(page);
  await expect(page.getByRole("heading", { level: 3, name: "Thoughts", exact: true })).toBeVisible();
  await expect(page.getByText("No thoughts noted on this day.").filter({ visible: true })).toHaveCount(1);

  await page.route(/\/api\/thoughts\?from=/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "Synthetic failure." } }) }));
  await page.goto(`/journal/${today}`);
  await expect(page.getByRole("alert").filter({ hasText: "Unable to load this day's thoughts." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry thoughts" })).toBeVisible();
});

test("hashtags open search", async ({ page }) => {
  await page.goto("/thoughts/new");
  await page.getByRole("textbox", { name: "Title (optional)" }).fill("Hashtag synthetic thought");
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill("Plan the sprint #work");
  await expect(page).toHaveURL(/\/thoughts\/\d+$/);
  await expect(page.getByRole("button", { name: "Remove tag work" })).toBeVisible();
  const saved = page.waitForResponse((response) => /\/api\/thoughts\/\d+$/.test(response.url()) && response.request().method() === "PUT" && response.ok());
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill("Plan the sprint #work now");
  await saved;
  await page.getByRole("link", { name: "Show thoughts tagged #work" }).click();
  await expect(page).toHaveURL(/\/thoughts\?tag=work$/);
  await expect(page.getByRole("link", { name: /Hashtag synthetic thought/ })).toBeVisible();

  await page.goto("/dashboard");
  const home = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await expect(home).toBeEnabled();
  await home.fill("Synthetic plan #work");
  await expect(savedStatus(page)).toBeVisible();
  await page.getByRole("button", { name: "Search for #work" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(dialog.getByRole("combobox", { name: "Search your journal" })).toHaveValue("#work");
  await expect(dialog.getByRole("option", { name: /Hashtag synthetic thought/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Goals" })).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Search your journal" }).focus();
  const count = await dialog.locator("input, button:not([disabled])").filter({ visible: true }).count();
  for (let index = 0; index < count; index += 1) await page.keyboard.press("Tab");
  await expect(dialog.getByRole("combobox", { name: "Search your journal" })).toBeFocused();
});

test("search filters", async ({ page }) => {
  const today = localDateString();
  const stamp = (date: string) => `${date}T12:00:00.000Z`;
  const days = Array.from({ length: 51 }, (_, index) => addDays(today, -(index + 1)));
  await restoreBackup(page.request, {
    ...backup,
    dailyEntries: days.map((date, index) => ({ date, content: `Synthetic walk ${index + 1}`, createdAt: stamp(date), updatedAt: stamp(date) })),
    thoughts: [
      { id: 1, typeId: null, title: "Synthetic recent walk", content: "Synthetic recent walk", createdAt: stamp(addDays(today, -2)), updatedAt: stamp(addDays(today, -2)) },
      { id: 2, typeId: null, title: "Synthetic old walk", content: "Synthetic old walk", createdAt: stamp(addDays(today, -90)), updatedAt: stamp(addDays(today, -90)) }
    ]
  });
  await page.goto("/dashboard");
  const trigger = page.getByRole("button", { name: "Search your journal" });
  const dialog = page.getByRole("dialog", { name: "Search" });
  const search = page.getByRole("combobox", { name: "Search your journal" });
  const results = (text: string) => dialog.getByRole("option").filter({ hasText: text });
  await trigger.click();
  await search.fill("walk");
  await dialog.getByRole("button", { name: "Thoughts", exact: true }).click();
  await dialog.getByRole("button", { name: "Past month" }).click();
  await expect(results("Synthetic recent walk")).toHaveCount(1);
  await expect(results("Synthetic old walk")).toHaveCount(0);
  await expect(results("Synthetic walk")).toHaveCount(0);
  await dialog.getByRole("button", { name: "All", exact: true }).click();
  await expect(dialog.getByText("Date and tag filters don’t apply to goals.")).toBeVisible();
  await dialog.getByRole("button", { name: "Any time" }).click();
  await dialog.getByRole("option", { name: /Show all journal results/ }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Journal", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(results("Synthetic walk")).toHaveCount(50);
  await expect(dialog.getByText("Showing the first 50 – refine your search.")).toBeVisible();
  await page.keyboard.press("Escape");
  await trigger.click();
  await search.fill("walk");
  await expect(dialog.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "Any time" })).toHaveAttribute("aria-pressed", "true");
  await expect(results("Synthetic old walk")).toHaveCount(1);
});

test("a search without a match says so in a status, not in an empty results list", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Search your journal" }).click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  const search = dialog.getByRole("combobox", { name: "Search your journal" });
  await expect(search).toHaveAttribute("aria-expanded", "true");
  await search.fill("zzzz");
  await expect(dialog.getByRole("status")).toHaveText("No matches for “zzzz”.");
  await expect(dialog.getByRole("listbox", { name: "Results" })).toHaveCount(0);
  await expect(search).toHaveAttribute("aria-expanded", "false");
  await page.screenshot({ path: test.info().outputPath("after.png"), animations: "disabled" });
  await search.fill("z".repeat(200));
  await expect(dialog.getByRole("status")).toContainText("zzzzz");
  expect(await dialog.getByRole("status").evaluate((status) => status.scrollWidth <= status.clientWidth), "a long search fits the window").toBe(true);
  await search.fill("Synthetic");
  await expect(dialog.getByRole("option").first()).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveText("");
});

test("prompt shuffle carries from dashboard to journal, and Home writes today in place", async ({ page }) => {
  const opened = localDateString();
  await page.goto("/dashboard");
  const card = page.getByRole("region", { name: "Today’s question" });
  const prompt = card.locator("p[aria-live]");
  const before = (await prompt.textContent()) ?? "";
  await card.getByRole("button", { name: "Another question" }).click();
  await expect(prompt).not.toHaveText(before);
  const shuffled = (await prompt.textContent()) ?? "";
  await page.getByRole("link", { name: "Open full page" }).click();
  await expect(page).toHaveURL(/\/journal\/\d{4}-\d{2}-\d{2}$/);
  expect(pathDay(page.url(), "/journal/")).toMatch(oneOf([opened, localDateString()]));
  await expect(page.getByRole("region", { name: "Today’s question" }).locator("p[aria-live]")).toHaveText(shuffled);
  await page.getByRole("textbox", { name: JOURNAL_PROMPT }).fill("Synthetic line after shuffle");
  await expect(savedStatus(page)).toBeVisible();
  await page.goto("/dashboard");
  const home = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await expect(home).toHaveValue("Synthetic line after shuffle");
  const homePage = await page.getByRole("link", { name: "Open full page" }).getAttribute("href");
  await home.fill("Synthetic line written on Home");
  await expect(savedStatus(page)).toBeVisible();
  await page.goto(homePage!);
  await expect(page.getByRole("textbox", { name: JOURNAL_PROMPT })).toHaveValue("Synthetic line written on Home");
});

test("wishlist dialog, tabs, and quick actions", async ({ page }) => {
  await page.goto("/wishlist?new=1");
  const dialog = page.getByRole("dialog", { name: "New goal" });
  await expect(dialog.getByRole("textbox", { name: "Title" })).toBeFocused();
  const startsOn = await dialog.getByLabel("Starts on").inputValue();
  await expect(dialog.getByLabel("Ends on")).toHaveValue(goalEndsOn(startsOn));
  await dialog.getByRole("textbox", { name: "Title" }).fill("Fresh synthetic wish");
  await dialog.getByRole("button", { name: "Add goal" }).click();
  const fresh = page.getByRole("article", { name: "Fresh synthetic wish" });
  await expect(fresh).toBeVisible();
  await expect(fresh).toBeFocused();
  await expect(fresh).toContainText(/Ends \d+ \w{3}/);
  await expect(fresh).not.toContainText("Ended");

  const all = page.getByRole("tab", { name: /^All/ });
  const working = page.getByRole("tab", { name: /^Working on/ });
  await expect(working).toHaveAttribute("aria-selected", "true");
  await working.focus();
  await working.press("End");
  await expect(page.getByRole("tab", { name: /^Paused/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: /^Paused/ }).press("Home");
  await expect(all).toHaveAttribute("aria-selected", "true");
  await all.press("ArrowRight");
  await expect(working).toHaveAttribute("aria-selected", "true");
  await working.press("Home");
  await expect(all).toHaveAttribute("aria-selected", "true");

  const active = page.getByRole("article", { name: "Synthetic wish search marker" });
  let releaseRefresh!: () => void;
  let refreshStarted!: () => void;
  const heldRefresh = new Promise<void>((resolve) => { releaseRefresh = resolve; });
  const pendingRefresh = new Promise<void>((resolve) => { refreshStarted = resolve; });
  let holdNextRefresh = true;
  await page.route("**/api/wishlist", async (route) => {
    if (route.request().method() === "GET" && holdNextRefresh) {
      holdNextRefresh = false;
      refreshStarted();
      await heldRefresh;
    }
    await route.continue();
  });
  await openRow(page, "Synthetic wish search marker");
  await active.getByRole("button", { name: "Mark complete Synthetic wish search marker" }).click();
  await pendingRefresh;
  await expect(active).toContainText("Finished in");
  const refreshed = page.waitForResponse((response) => response.url().endsWith("/api/wishlist") && response.request().method() === "GET" && response.ok());
  releaseRefresh();
  await refreshed;
  await expect(page.getByRole("button", { name: "Undo for Synthetic wish search marker" })).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Moved to Done" })).toHaveCount(1);
  await expect(page.getByText("Moved to Done", { exact: true })).toBeVisible();
  const editDialog = page.getByRole("dialog", { name: "Edit goal" });
  await openRow(page, "Synthetic wish search marker");
  await active.getByRole("button", { name: /^Edit / }).click();
  await editDialog.getByLabel("Status").selectOption("dropped");
  await editDialog.getByRole("button", { name: "Save changes" }).click();
  await expect(active).toContainText(/Paused at \d+%/);
  await openRow(page, "Synthetic wish search marker");
  await active.getByRole("button", { name: /^Edit / }).click();
  await editDialog.getByLabel("Status").selectOption("active");
  await editDialog.getByRole("button", { name: "Save changes" }).click();
  await expect(active).toContainText(/(Ends|Ended) /);
});

test("wishlist dialog stays open and cannot cancel or delete during a held save", async ({ page }) => {
  await page.goto("/wishlist");
  const item = page.getByRole("article", { name: "Synthetic wish search marker" });
  await openRow(page, "Synthetic wish search marker");
  await item.getByRole("button", { name: /^Edit / }).click();
  const dialog = page.getByRole("dialog", { name: "Edit goal" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Saved after waiting");
  let releaseSave!: () => void;
  let saveStarted!: () => void;
  const heldSave = new Promise<void>((resolve) => { releaseSave = resolve; });
  const pendingSave = new Promise<void>((resolve) => { saveStarted = resolve; });
  await page.route("**/api/wishlist/*", async (route) => {
    if (route.request().method() === "PUT") { saveStarted(); await heldSave; }
    await route.continue();
  });
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await pendingSave;
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Delete goal" })).toBeDisabled();
  await expect(dialog).toBeVisible();
  releaseSave();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Saved after waiting" })).toBeVisible();
});

test("wishlist edit waits for an earlier quick action and keeps its returned state", async ({ page }) => {
  await page.goto("/wishlist");
  const item = page.getByRole("article", { name: "Synthetic wish search marker" });
  let releaseQuickAction!: () => void;
  let quickActionStarted!: () => void;
  const heldQuickAction = new Promise<void>((resolve) => { releaseQuickAction = resolve; });
  const pendingQuickAction = new Promise<void>((resolve) => { quickActionStarted = resolve; });
  const writes: Array<{ title: string; completedAt: string | null }> = [];
  await page.route("**/api/wishlist/*", async (route) => {
    if (route.request().method() === "PUT") {
      writes.push(JSON.parse(route.request().postData()!));
      if (writes.length === 1) { quickActionStarted(); await heldQuickAction; }
    }
    await route.continue();
  });
  await openRow(page, "Synthetic wish search marker");
  await item.getByRole("button", { name: "Mark complete Synthetic wish search marker" }).click();
  await pendingQuickAction;
  await item.getByRole("button", { name: /^Edit / }).click();
  const dialog = page.getByRole("dialog", { name: "Edit goal" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Edited after completion");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  releaseQuickAction();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(await openSealed("wish-title", writes[1].title)).toBe("Edited after completion");
  expect(writes[1].completedAt).toBe(writes[0].completedAt);
  await page.reload();
  await page.getByRole("tab", { name: /^Done/ }).click();
  await expect(page.getByRole("article", { name: "Edited after completion" })).toContainText("Finished in");
});

test("on this day card", async ({ page }) => {
  const card = page.getByRole("region", { name: "On this day" });
  await page.route("**/api/memories/on-this-day*", (route) => route.fulfill({ json: { items: [] } }));
  await page.goto("/dashboard");
  await expect(card.getByRole("heading", { name: "On this day" })).toBeVisible();
  await expect(card.getByText("Nothing from this day in earlier years yet.")).toBeVisible();
  await card.getByRole("link", { name: "All memories" }).click();
  await expect(page).toHaveURL(/\/memories$/);

  const today = localDateString();
  const past = (years: number) => `${Number(today.slice(0, 4)) - years}${today.slice(4)}`;
  const items = await sealMemories([
    { kind: "journal", date: past(1), occurredOn: past(1), excerpt: "Synthetic one", wordCount: 2 },
    { kind: "thought", id: 901, occurredOn: past(2), createdAt: `${past(2)}T10:00:00.000Z`, title: "Synthetic two", typeName: "Sample", excerpt: "Two" },
    { kind: "journal", date: past(3), occurredOn: past(3), excerpt: "Synthetic three", wordCount: 2 },
    { kind: "journal", date: past(4), occurredOn: past(4), excerpt: "Synthetic four", wordCount: 2 },
  ]);
  await page.unroute("**/api/memories/on-this-day*");
  await page.route("**/api/memories/on-this-day*", (route) => route.fulfill({ json: { items } }));
  await page.goto("/dashboard");
  const memory = page.getByRole("region", { name: "A year ago today" });
  await expect(card).toHaveCount(0);
  await expect(memory.getByRole("link", { name: "Open that day" })).toHaveAttribute("href", `/journal/${past(1)}`);
  await expect(memory.getByRole("link", { name: `Also on this day in ${past(2).slice(0, 4)}` })).toHaveAttribute("href", "/thoughts/901");
  await expect(memory.getByText("Synthetic one")).toBeVisible();
});

test("memories pagination moves focus and ends cleanly", async ({ page }) => {
  await page.route("**/api/memories/on-this-day*", (route) => route.fulfill({ json: { items: [] } }));
  let pages = 0;
  const opened = localDateString();
  const queries: URLSearchParams[] = [];
  const first = await sealMemories([{ kind: "journal", date: "2026-09-02", occurredOn: "2026-09-02", excerpt: "Synthetic journal", wordCount: 2 }]);
  const second = await sealMemories([{ kind: "thought", id: 1, occurredOn: "2026-09-01", createdAt: "2026-09-01T10:00:00.000Z", title: "Older synthetic thought", typeName: "Sample", excerpt: "Older" }]);
  await page.route("**/api/memories?*", async (route) => {
    pages++;
    queries.push(new URL(route.request().url()).searchParams);
    await route.fulfill({ json: pages === 1 ? { items: first, nextCursor: "synthetic-cursor" } : { items: second, nextCursor: null } });
  });
  await page.goto("/memories");
  await page.getByRole("button", { name: "Load older memories" }).click();
  await expect(page.getByRole("heading", { name: /^Tuesday 1 September( 2026)?/ })).toBeFocused();
  await expect(page.getByRole("button", { name: "Load older memories" })).toHaveCount(0);
  expect(pages).toBe(2);
  expect(queries[0].get("before")).toMatch(oneOf([opened, localDateString()].map(otherDaysBefore)));
  expect(queries[0].has("cursor")).toBe(false);
  expect(queries[1].get("cursor")).toBe("synthetic-cursor");
  expect(queries[1].has("before")).toBe(false);
});

test("memories empty first page offers new writing and no pagination", async ({ page }) => {
  await page.route("**/api/memories/on-this-day*", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/memories?*", (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  const days = await daysDuring(async () => {
    await page.goto("/memories");
    await expect(page.getByRole("heading", { name: "Nothing to look back on yet" })).toBeVisible();
  });
  await expect(page.getByRole("link", { name: "Write today's page" })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Write today's page" })).toHaveAttribute("href", oneOf(days.map((day) => `/journal/${day}`)));
  await expect(page.getByRole("button", { name: "Load older memories" })).toHaveCount(0);
});

test("a tagged row shows its tag once, and a missing thought offers a way back", async ({ page }) => {
  await page.goto("/thoughts");
  await page.getByRole("textbox", { name: "Your thought" }).fill("Synthetic tagged title\nSynthetic tagged body #synthtag");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const row = page.getByRole("link", { name: /Synthetic tagged title/ });
  await expect(row).toContainText("Synthetic tagged body");
  expect((await row.innerText()).match(/#synthtag/g)?.length).toBe(1);

  await page.goto("/thoughts/999999999");
  await expect(page.getByRole("heading", { level: 2, name: "Thought not found." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to thoughts" })).toHaveAttribute("href", "/thoughts");
  await expect(page.getByRole("button", { name: "Retry thought" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Title (optional)" })).toHaveCount(0);
});

test("unsent changes to a thought deleted on another device can be copied, saved as a new thought or discarded", async ({ context, page }, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const user = await userIdOf(page);
  const thoughtId = () => new URL(page.url()).pathname.split("/").pop()!;
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":thought:")));
  const text = "Synthetic shared title\n\nSynthetic unsent words";
  const openDeleted = async () => {
    await expect(page).toHaveURL(/\/thoughts\/\d+$/);
    const id = thoughtId();
    await expect(page.getByRole("textbox", { name: "Title (optional)" })).toHaveValue("Synthetic shared title");
    await page.goto("/dashboard");
    await seed(page, {
      [`nowment:${user}:thought:${id}`]: JSON.stringify({ typeId: null, title: "Synthetic shared title", content: "Synthetic unsent words" }),
      [`nowment:${user}:thought:${id}:base`]: STALE_BASE
    });
    expect((await page.request.delete(`/api/thoughts/${id}`, { headers: writeHeaders() })).ok()).toBe(true);
    await page.reload();
    await page.getByRole("link", { name: `Thought ${id}`, exact: true }).click();
    await expect(page.getByRole("heading", { level: 2, name: "This thought no longer exists." })).toBeVisible();
    await expect(page.getByRole("region", { name: "Unsaved text" })).toHaveText(text);
    return id;
  };

  await page.goto("/thoughts");
  await page.getByRole("textbox", { name: "Your thought" }).fill("Synthetic shared title\nSynthetic saved words");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("link", { name: /Synthetic shared title/ }).click();
  const first = await openDeleted();
  await page.screenshot({ path: testInfo.outputPath("after.png") });
  await fits(page, "the deleted thought");
  expect((await new AxeBuilder({ page }).include("section[aria-labelledby=thought-leaf-title]").analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "Copy text" }).click();
  await expect(page.getByText("Copied.", { exact: true })).toBeVisible();
  expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n")).toBe(text);

  await page.getByRole("button", { name: "Save as new thought" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/thoughts/${first}$`));
  await expect(page.getByRole("textbox", { name: "Thought", exact: true })).toHaveValue("Synthetic unsent words");
  await expect.poll(drafts).toEqual([]);

  const second = await openDeleted();
  await page.getByRole("button", { name: "Discard draft" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Thought not found." })).toBeFocused();
  expect(await drafts()).toEqual([]);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByRole("link", { name: `Thought ${second}`, exact: true })).toHaveCount(0);
});

test("a captured thought is deleted with Undo from its page", async ({ page }) => {
  await page.goto("/thoughts");
  const capture = page.getByRole("textbox", { name: "Your thought" });
  await expect(capture).toHaveAttribute("aria-keyshortcuts", "N");
  await capture.fill("Synthetic captured thought");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const row = page.getByRole("link", { name: /Synthetic captured thought/ });
  await expect(row).toBeVisible();
  await expect(capture).toHaveValue("");

  const filters = page.getByRole("button", { name: "Filters" });
  await filters.click();
  await expect(filters).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("searchbox", { name: "Search titles, text and tags" }).fill("Synthetic captured");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/thoughts\?q=Synthetic\+captured$/);
  await expect(row).toBeVisible();

  await row.click();
  await expect(page).toHaveURL(/\/thoughts\/\d+\?q=Synthetic\+captured$/);
  const id = new URL(page.url()).pathname.split("/").pop();
  await expect(page.getByRole("link", { name: "New thought" })).toBeVisible();
  const more = page.getByRole("button", { name: "More", exact: true });
  await more.click();
  await expect(page.locator("#thought-more")).toContainText("Created");
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await more.click();
  await page.getByRole("button", { name: "Delete thought" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/thoughts\?q=Synthetic\+captured$/);
  const toast = page.getByRole("status").filter({ hasText: "Thought deleted." });
  await expect(toast).toBeVisible();
  await expect(row).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(page).toHaveURL(new RegExp(`/thoughts/${id}$`));
  await expect(page.getByRole("textbox", { name: "Title (optional)" })).toHaveValue("Synthetic captured thought");
});

test("searching and choosing a type keep focus on the search box and the Filters button", async ({ page }) => {
  await page.goto("/thoughts");
  await page.getByRole("textbox", { name: "Your thought" }).fill("Synthetic focus thought");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: /Synthetic focus thought/ })).toBeVisible();

  const search = page.getByRole("searchbox", { name: "Search titles, text and tags" });
  await search.fill("Synthetic focus");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/thoughts\?q=Synthetic\+focus$/);
  await expect(page.getByRole("link", { name: /Synthetic focus thought/ })).toBeVisible();
  await expect(search).toBeFocused();

  const filters = page.getByRole("button", { name: "Filters" });
  await filters.click();
  const options = page.locator("#thought-filters").getByRole("button", { pressed: false });
  if (await options.count()) {
    await options.first().click();
    await expect(page).toHaveURL(/typeId=/);
    await expect(filters).toBeFocused();
  }
});

test("thought types are managed from the thoughts page", async ({ page }) => {
  await page.goto("/thoughts");
  await page.getByRole("button", { name: "Manage types" }).click();
  const dialog = page.getByRole("dialog", { name: "Thought types" });
  await dialog.getByRole("textbox", { name: "New thought type" }).fill("Temporary sample");
  await dialog.getByRole("button", { name: "Add type" }).click();
  const type = dialog.getByRole("listitem").filter({ has: page.getByRole("textbox", { name: "Thought type Temporary sample" }) });
  await expect(type).toBeVisible();
  await type.getByRole("textbox").fill("Renamed sample");
  await type.getByRole("button", { name: "Rename" }).click();
  await expect(dialog.getByRole("textbox", { name: "Thought type Renamed sample" })).toBeVisible();
  const renamed = dialog.getByRole("listitem").filter({ has: page.getByRole("textbox", { name: "Thought type Renamed sample" }) });
  await renamed.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete this type?" }).getByRole("button", { name: "Delete type" }).click();
  await expect(dialog.getByRole("textbox", { name: "Thought type Renamed sample" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Manage types" })).toBeFocused();
});

test("settings rollback, backup, and confirmed restore", async ({ page }) => {
  await page.goto("/settings#appearance");
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  let releaseFailure!: () => void;
  let requestStarted!: () => void;
  const heldFailure = new Promise<void>((resolve) => { releaseFailure = resolve; });
  const pendingRequest = new Promise<void>((resolve) => { requestStarted = resolve; });
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "PUT") {
      requestStarted();
      await heldFailure;
      await route.fulfill({ status: 500, json: { error: "Synthetic failure" } });
    }
    else await route.continue();
  });
  await page.getByRole("radio", { name: "Light" }).check();
  await pendingRequest;
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  releaseFailure();
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  await page.unrouteAll();

  await showPane(page, "backup");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download a backup" }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(exported.schemaVersion).toBe(5);
  for (const key of ["dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"] as const) {
    expect(exported[key]).toHaveLength(backup[key].length);
  }
  let restorePosts = 0;
  await page.route("**/api/restore", async (route) => {
    if (route.request().method() === "POST") restorePosts++;
    await route.continue();
  });
  await page.getByLabel("Restore backup file").setInputFiles({ name: "synthetic.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.getByText("This file holds 1 daily entries, 1 thought types, 2 thoughts, 3 goals.")).toBeVisible();
  await page.getByRole("button", { name: "Restore backup", exact: true }).click();
  await page.getByRole("dialog", { name: "Replace everything with this backup?" }).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog", { name: "Replace everything with this backup?" })).toHaveCount(0);
  expect(restorePosts).toBe(0);
  await page.getByRole("button", { name: "Restore backup", exact: true }).click();
  await page.getByRole("dialog", { name: "Replace everything with this backup?" }).getByRole("button", { name: "Restore backup" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored 1 daily entries" }).first()).toBeVisible();
  expect(restorePosts).toBe(1);
  await showPane(page, "appearance");
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
});

test("markdown export downloads the whole journal", async ({ page }) => {
  await page.goto("/settings#markdown");
  await page.getByRole("button", { name: "Load entries" }).click();
  await expect(page.getByLabel("Year")).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download as text" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("nowment-journal-all.md");
  expect((await readFile(await download.path(), "utf8")).startsWith("# Nowment journal")).toBe(true);
});

test("print view opens from Settings with the title page and the chosen days", async ({ page }) => {
  await page.goto("/settings#print");
  await expect(page.getByRole("heading", { level: 2, name: "Print or save as PDF" })).toBeVisible();
  await page.getByRole("radio", { name: /^Another year/ }).check();
  await page.getByLabel("Year", { exact: true }).fill("20");
  await page.getByRole("button", { name: "Open print view" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter the year as four digits." })).toBeVisible();
  await expect(page.getByLabel("Year", { exact: true })).toBeFocused();
  await expect(page).toHaveURL(/\/settings#print$/);

  await page.getByRole("radio", { name: "Choose dates" }).check();
  for (const [name, day] of [["From", "1"], ["To", "30"]]) {
    const group = page.getByRole("group", { name, exact: true });
    await group.getByLabel("Day").fill(day);
    await group.getByLabel("Month").selectOption("9");
    await group.getByLabel("Year").fill("2026");
  }
  await page.getByRole("button", { name: "Open print view" }).click();
  await expect(page).toHaveURL(/\/print\?from=2026-09-01&to=2026-09-30$/);
  await expect(page).toHaveTitle("Nowment journal – 1 to 30 September 2026");
  const sheet = page.getByRole("article");
  await expect(sheet.getByRole("heading", { level: 1, name: "Nowment journal" })).toBeVisible();
  await expect(sheet.getByText("1 to 30 September 2026", { exact: true })).toBeVisible();
  await expect(sheet.getByText("1 day · 4 words", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("heading", { level: 2 })).toHaveText(["Wednesday 2 September 2026"]);
  await expect(sheet.getByText("Synthetic journal search marker.", { exact: true })).toBeVisible();
  await fits(page, "print view");

  const options = page.getByRole("region", { name: "Print options" });
  await expect(options.getByRole("status")).toHaveText("Ready to print.");
  const newPages = options.getByRole("checkbox", { name: "Start each day on a new page" });
  await expect(newPages).not.toBeChecked();
  await newPages.check();
  await page.evaluate(() => { Object.assign(window, { printed: 0, print: () => { (window as unknown as { printed: number }).printed += 1; } }); });
  await options.getByRole("button", { name: "Print or save as PDF" }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);

  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  const heading = sheet.getByRole("heading", { level: 1 });
  await expect(heading).toHaveCSS("color", "rgb(236, 238, 241)");
  await page.emulateMedia({ media: "print" });
  await expect(heading).toHaveCSS("color", "rgb(28, 28, 30)");
  await expect(page.getByRole("region", { name: "Print options" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toHaveCount(0);
  await expect(sheet.getByText("Synthetic journal search marker.", { exact: true })).toBeVisible();
  await page.emulateMedia({ media: "screen" });

  await options.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/\/settings#print$/);
  await expect(page.getByRole("heading", { level: 2, name: "Print or save as PDF" })).toBeVisible();
});

test("print view explains an empty range or a bad link, and the year review links its year", async ({ page }) => {
  await page.goto("/print?from=2026-09-03&to=2026-09-04");
  await expect(page.getByText("Nothing written from 3 to 4 September 2026.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Choose other days" })).toHaveAttribute("href", "/settings#print");
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toHaveCount(0);

  await page.goto("/print?from=2026-09-04&to=2026-09-03");
  await expect(page.getByText("This print link's first day comes after its last day.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Choose the days" })).toHaveAttribute("href", "/settings#print");

  await page.goto("/year/2026");
  const link = page.getByRole("link", { name: "Print this year" });
  await expect(link).toHaveAttribute("href", "/print?from=2026-01-01&to=2026-12-31");
  await link.click();
  await expect(page).toHaveURL(/\/print\?from=2026-01-01&to=2026-12-31$/);
  await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toHaveText(["Wednesday 2 September 2026"]);
});

test("weekly review", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Review your week" }).click();
  await expect(page).toHaveURL(/\/week$/);
  await expect(page.getByRole("heading", { name: "Your week" })).toBeVisible();
  await expect(page.getByText(/^You wrote on \d of the last 7 days, /)).toBeVisible();
  for (const name of ["Journal", "Thoughts", "Goals due or overdue"]) await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  const days = await daysDuring(async () => {
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: /Review your week/ })).toHaveAttribute("href", "/week");
  });
  await expect(page.getByRole("link", { name: /Year in review/ })).toHaveAttribute("href", oneOf(days.map((day) => `/year/${reviewYear(day)}`)));
});

test("year in review", async ({ page }) => {
  const year = new Date().getFullYear();
  await page.goto(`/year/${year}`);
  await expect(page.getByRole("heading", { name: `${year} in review` })).toBeVisible();
  await expect(page.getByRole("link", { name: "Next year" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Next year, not yet" })).toHaveAttribute("aria-disabled", "true");
  const pastDay = `${year - 1}-02-11`;
  const saved = await saveDay(page.request, pastDay, "Synthetic past year page");
  expect(saved.ok(), `Past-year save failed with HTTP ${saved.status()}`).toBeTruthy();
  await page.getByRole("link", { name: "Previous year" }).click();
  await expect(page).toHaveURL(new RegExp(`/year/${year - 1}$`));
  const written = await page.request.get("/api/review/written-days");
  expect(written.ok()).toBeTruthy();
  const first: string = (await written.json()).dates[0];
  const startMonth = first.startsWith(`${year - 1}-`) ? Number(first.slice(5, 7)) : 1;
  const months = page.getByRole("region", { name: "Month by month" });
  await expect(months.getByRole("heading", { level: 3 })).toHaveCount(13 - startMonth);
  const startName = new Date(year - 1, startMonth - 1, 1).toLocaleString("en-GB", { month: "long" });
  await expect(months.getByRole("link", { name: startName, exact: false }).first()).toHaveAttribute("href", `/journal/${year - 1}-${String(startMonth).padStart(2, "0")}-01`);
  if (startMonth > 1) await expect(page.getByText(new RegExp(`^since ${Number(first.slice(8))} ${startName}$`))).toBeVisible();
  await expect(months.getByRole("link", { name: "December", exact: false }).first()).toHaveAttribute("href", `/journal/${year - 1}-12-01`);
  await expect(months.locator(`a[href="/journal/${pastDay}"]`)).toHaveAttribute("aria-label", /, 4 words$/);
  await page.goto("/year/abc");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found." })).toBeVisible();
});

test("an invalid signed-in URL answers 404 with the not-found page inside the app", async ({ page }) => {
  for (const path of ["/journal/2026-13-45", "/year/12", "/thoughts/abc"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Page not found." }), path).toBeFocused();
    await expect(page.getByRole("main"), path).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Primary navigation" }).first(), path).toBeVisible();
    for (const name of ["Sign in", "Create account"]) await expect(page.getByRole("link", { name, exact: true }), `${path} ${name}`).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Go to Home" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { level: 1, name: "Home", exact: true })).toBeAttached();
  await expect(page.getByText("Loading journal…")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("main") !== null)).toBe(true);
});

test("desktop and mobile route captures", async ({ page }, testInfo) => {
  const year = new Date().getFullYear();
  const pageHead = new Set(["thoughts", "thought-editor", "wishlist", "memories", "week", "year"]);
  const routes = [
    ["dashboard", "/dashboard", "Home"],
    ["journal", "/journal/2026-09-02", year === 2026 ? "Wednesday 2 September" : "Wednesday 2 September 2026"],
    ["thoughts", "/thoughts", "Thoughts"],
    ["thought-editor", "/thoughts/new", "Thoughts"],
    ["wishlist", "/wishlist", "Goals"],
    ["memories", "/memories", "Memories"],
    ["settings", "/settings", "Settings"],
    ["week", "/week", "Your week"],
    ["year", `/year/${year}`, `${year} in review`]
  ] as const;
  for (const [name, url, title] of routes) {
    await page.goto(url);
    await expect(page.getByRole("heading", { name: title, level: 1, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} horizontal overflow`).toBe(true);
    if (pageHead.has(name)) await expect(page.locator("h1 > span[aria-hidden='true']").first()).toBeVisible();
    expect(await page.evaluate(() => [...document.querySelectorAll("[class]")].filter((e) => [...e.classList].some((c) => c.startsWith("s-"))).length), `${name} s-* classes`).toBe(0);
    if (name === "settings") {
      await showPane(page, "life");
      const birth = page.getByRole("group", { name: "Birth date" });
      for (const id of ["#birth-day", "#birth-month", "#birth-year"]) await expect(birth.locator(id)).toBeVisible();
      expect((await birth.boundingBox())?.width, `${name} birth date width`).toBeGreaterThan(100);
    }
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(name, { path, contentType: "image/png" });
  }
});

test("client navigation focuses each page h1", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one viewport is enough for the focus checks");
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  const h1 = (name: string) => page.getByRole("heading", { level: 1, name, exact: true });
  await page.goto("/dashboard");
  await expect(h1("Home")).toBeVisible();
  for (const title of ["Memories", "Thoughts", "Goals", "Home"]) {
    await nav.getByRole("link", { name: title, exact: true }).click();
    await expect(h1(title)).toBeFocused();
  }
  const journalDays = await daysDuring(async () => {
    await nav.locator('a[href="/journal"]').click();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page).toHaveURL(/\/journal\/\d{4}-\d{2}-\d{2}$/);
  });
  expect(pathDay(page.url(), "/journal/")).toMatch(oneOf(journalDays));
  await page.getByRole("complementary", { name: "Month and this day" }).getByRole("link", { name: "New thought" }).click();
  await expect(page).toHaveURL(/\/thoughts\/new$/);
  await expect(h1("Thoughts")).toBeFocused();
  await nav.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByRole("link", { name: "Review your week" }).click();
  await expect(h1("Your week")).toBeFocused();
  const reviewDays = await daysDuring(async () => {
    await nav.getByRole("link", { name: "Home", exact: true }).click();
    await page.getByRole("link", { name: /Year in review/ }).click();
    await expect(page).toHaveURL(/\/year\/\d{4}$/);
  });
  const shownYear = pathDay(page.url(), "/year/");
  expect(shownYear).toMatch(oneOf(reviewDays.map(reviewYear)));
  await expect(h1(`${shownYear} in review`)).toBeFocused();
  await page.getByRole("button", { name: /^Account menu for / }).click();
  await page.getByRole("region", { name: "Account", exact: true }).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(h1("Settings")).toBeFocused();
});

test("Home is a spread: today's page with the editor, then the week, then the year", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Home", exact: true })).toBeAttached();
  await expect(page.getByRole("region", { name: "Last 7 days", exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Today’s page" }).getByRole("textbox", { name: JOURNAL_PROMPT })).toBeVisible();
  await expect(page.getByRole("list", { name: "Last 7 days" }).getByRole("link")).toHaveCount(7);
  await expect(page.getByRole("region", { name: /^(On this day|A year ago today|\d+ years ago today)$/ })).toBeVisible();
  for (const name of ["Earlier days", "Goals", "Latest thoughts", "Your year"]) await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Life in weeks" })).toHaveCount(0);
  for (const gone of ["At a glance", "Writing streak", "Words per day"]) await expect(page.getByRole("region", { name: gone })).toHaveCount(0);
  const goals = page.getByRole("region", { name: "Goals", exact: true }).getByRole("listitem");
  expect(await goals.count()).toBeGreaterThan(0);
  expect(await goals.count()).toBeLessThanOrEqual(3);
  for (const text of await goals.allTextContents()) {
    expect(text).toMatch(/\d+%/);
    expect(text).not.toMatch(/Behind|On track|Overdue/);
  }
});

test("Home empty, error, loading and optional states", async ({ page }) => {
  const empty = { month: { daysWritten: 0, wordsWritten: 0, elapsedDays: 1, completionPercent: 0 }, streak: { count: 0, endsOn: null }, recentThoughts: [], wishlist: { active: 0, completed: 0, dropped: 0 }, birthDate: null, activity: [] };
  let answer: { status: number; json: unknown } = { status: 200, json: empty };
  let hold: Promise<void> | null = null;
  await page.route("**/api/dashboard*", async (route) => { if (hold) await hold; await route.fulfill(answer); });
  await page.route("**/api/wishlist", (route) => route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.continue());

  await page.goto("/dashboard");
  const guide = page.getByRole("region", { name: "What’s in Nowment" });
  await expect(guide).toBeVisible();
  for (const [name, href] of [["Journal", "/journal"], ["Thoughts", "/thoughts"], ["Memories", "/memories"], ["Goals", "/wishlist"]]) await expect(guide.getByRole("link", { name: new RegExp(`^${name} `) })).toHaveAttribute("href", href);
  await expect(page.getByRole("region", { name: "Last 7 days", exact: true })).toHaveCount(0);

  const quiet = { ...empty, wishlist: { active: 0, completed: 1, dropped: 0 } };
  answer = { status: 200, json: quiet };
  await page.reload();
  await expect(page.getByText("Your earlier pages gather here once you have written a few.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a goal" })).toHaveAttribute("href", "/wishlist");
  await expect(guide).toHaveCount(0);

  answer = { status: 500, json: { error: { code: "x", message: "Synthetic failure" } } };
  await page.reload();
  await expect(page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Retry", exact: true }) })).toBeVisible();
  answer = { status: 200, json: quiet };
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("region", { name: "Last 7 days", exact: true })).toBeVisible();

  let release!: () => void;
  hold = new Promise<void>((resolve) => { release = resolve; });
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: /Loading your home page/ })).toBeVisible();
  release();
  await expect(page.getByRole("region", { name: "Last 7 days", exact: true })).toBeVisible();

  hold = null;
  await page.unroute("**/api/wishlist");
  await page.route("**/api/wishlist", (route) => route.request().method() === "GET" ? route.fulfill({ status: 500, json: { error: { code: "x", message: "x" } } }) : route.continue());
  await page.reload();
  await expect(page.getByRole("region", { name: "Goals", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a goal" })).toHaveCount(0);
});

test("wishlist rows in every tab", async ({ page }) => {
  const base = { notes: "", category: "", progress: 0, createdAt: "2000-01-01T00:00:00Z", updatedAt: "2000-01-01T00:00:00Z", completedAt: null, droppedAt: null };
  const items = await sealWishes([
    { ...base, id: 9001, title: "Stub complete", startsOn: "2000-01-01", endsOn: "2000-12-31", progress: 100, completedAt: "2000-06-01T00:00:00Z", state: "complete" },
    { ...base, id: 9002, title: "Stub dropped", startsOn: "2000-01-01", endsOn: "9999-12-31", droppedAt: "2000-06-01T00:00:00Z", state: "dropped" },
    { ...base, id: 9003, title: "Stub upcoming", startsOn: "9998-01-01", endsOn: "9999-12-31", state: "upcoming" },
    { ...base, id: 9004, title: "Stub active", startsOn: "2000-01-01", endsOn: "9999-12-31", state: "active" },
    { ...base, id: 9005, title: "Stub overdue", startsOn: "2000-01-01", endsOn: "2000-12-31", state: "overdue" }
  ]);
  await page.route("**/api/wishlist", (route) => route.request().method() === "GET" ? route.fulfill({ json: items }) : route.continue());
  await page.goto("/wishlist");
  const tabs = page.getByRole("tablist", { name: "Goal status" }).getByRole("tab");
  await expect(tabs.first()).toBeVisible();
  const count = await tabs.count();
  expect(count).toBeGreaterThan(1);
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    await tabs.nth(i).click();
    const articles = page.getByRole("tabpanel").getByRole("article");
    const total = await articles.count();
    expect(total, `tab ${i} rows`).toBeGreaterThan(0);
    await expect(page.getByRole("tabpanel").locator("article input[type=checkbox]")).toHaveCount(0);
    for (const article of await articles.all()) await expect(article).toContainText(/Ends |Ended |Finished|Paused at /);
    for (const title of await page.getByRole("tabpanel").locator("article h2").allTextContents()) seen.add(title.trim());
  }
  for (const title of ["Stub complete", "Stub dropped", "Stub upcoming", "Stub active", "Stub overdue"]) expect(seen.has(title), `${title} appears in a tab`).toBe(true);
  await page.getByRole("tab", { name: /^Paused/ }).click();
  await expect(page.getByRole("article", { name: "Stub dropped" })).toBeVisible();
  await page.getByRole("tab", { name: /^Working on/ }).click();
  await expect(page.getByRole("article", { name: "Stub upcoming" })).toBeVisible();
});

test("touch targets and one primary", async ({ page }) => {
  const today = localDateString();
  for (const url of ["/dashboard", `/journal/${today}`, "/wishlist", "/thoughts"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toBeAttached();
    await page.waitForFunction(() => document.getAnimations().length === 0);
    const result = await page.evaluate(() => {
      const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== "hidden"; };
      const small = [...document.querySelectorAll("main a, main button, main [role=tab]")].filter((el) => visible(el) && !el.matches("p a"))
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 20)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
      const primaries = [...document.querySelectorAll(".primary")].filter((el) => visible(el) && !el.closest("[role=dialog], dialog")).length;
      return { small, primaries };
    });
    if (url !== "/thoughts") expect(result.small, `${url} targets under 44px`).toEqual([]);
    expect(result.primaries, `${url} primaries`).toBeLessThanOrEqual(1);
  }
});

test("narrow widths", async ({ page }) => {
  const today = localDateString();
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    for (const url of ["/dashboard", `/journal/${today}`, "/wishlist"]) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).toBeAttached();
      await fits(page, `${url} at ${width}px`);
    }
    await page.goto("/dashboard");
    const question = await page.getByRole("region", { name: "Today’s question" }).boundingBox();
    const week = await page.getByRole("list", { name: "Last 7 days" }).boundingBox();
    expect(question!.y, `today’s question above the week at ${width}px`).toBeLessThan(week!.y);
  }
});

const reminder = (over = {}) => ({ time: null, timeZone: null, devices: 0, thisDevice: false, publicKey: null, ...over });
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const deviceRequests = (on: Page | BrowserContext) => {
  const seen: string[] = [];
  on.on("request", (request) => { if (new URL(request.url()).pathname === "/api/reminder/device") seen.push(request.method()); });
  return seen;
};

test("reminder card states and retry", async ({ page }) => {
  const devices = deviceRequests(page);
  let answer: { status: number; json: unknown } = { status: 200, json: reminder() };
  await page.route("**/api/reminder", (route) => route.fulfill(answer));
  await page.goto("/settings#reminder");
  const card = page.getByRole("region", { name: "Daily reminder" });
  await expect(card.getByText("Reminders aren't set up on this server yet.")).toBeVisible();
  await expect(page.getByLabel("Remind me to write")).toHaveCount(0);

  answer = { status: 500, json: { error: { code: "x", message: "x" } } };
  await page.reload();
  const retry = card.getByRole("button", { name: "Retry reminder" });
  await expect(retry).toBeVisible();

  answer = { status: 200, json: reminder({ publicKey: "BKey" }) };
  await retry.click();
  await expect(page.getByLabel("Remind me to write")).not.toBeChecked();
  await expect(page.getByLabel("Reminder time")).toHaveValue("20:00");
  await expect(card.getByText("Notifications are blocked")).toHaveCount(0);
  await expect(card.getByText("Not asked yet. Nowment asks when you turn reminders on.")).toBeVisible();
  expect(devices).toEqual([]);
});

test("a browser that allows notifications says so and shows the test reminder", async ({ context, page }) => {
  await context.grantPermissions(["notifications"]);
  await page.route("**/api/reminder", (route) => route.fulfill({ json: reminder({ time: "20:00", timeZone: "Europe/London", devices: 1, thisDevice: true, publicKey: "BKey" }) }));
  await page.goto("/settings#reminder");
  const card = page.getByRole("region", { name: "Daily reminder" });
  await expect(card.getByText("Allowed in this browser")).toBeVisible();
  await card.getByRole("button", { name: "Send a test" }).click();
  await expect(card.getByText("Test sent. It should appear in a moment.")).toBeVisible();
  const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(({ title, body }) => ({ title, body })));
  await expect.poll(shown).toEqual([{ title: "Nowment", body: "A moment to write today's entry." }]);
});

test("reminder off switch in non-ready states", async ({ context, page }) => {
  const methods: string[] = [];
  const devices = deviceRequests(context);
  let on = true;
  await context.route("**/api/reminder", (route) => {
    const method = route.request().method();
    methods.push(method);
    if (method === "DELETE") on = false;
    return route.fulfill({ json: on ? reminder({ time: "20:00", timeZone: "Europe/London", devices: 2, publicKey: "BKey" }) : reminder({ publicKey: "BKey" }) });
  });
  const card = (at: Page) => at.getByRole("region", { name: "Daily reminder" });
  const summary = "Reminders are on for 2 device(s) at 20:00 in Europe/London.";

  await context.grantPermissions([]);
  await page.goto("/settings#reminder");
  await expect(card(page).getByText("Notifications are blocked for Nowment.")).toBeVisible();
  await expect(card(page).getByText(summary)).toBeVisible();
  await card(page).getByRole("button", { name: "Turn off reminders" }).click();
  await expect(page.locator("#status")).toContainText("Reminder turned off.");
  expect(methods).toContain("DELETE");
  await expect(card(page).getByText(summary)).toHaveCount(0);

  on = true;
  await context.clearPermissions();
  const noPush = await context.newPage();
  await noPush.addInitScript(() => { delete (window as { PushManager?: unknown }).PushManager; });
  await noPush.goto("/settings#reminder");
  await expect(card(noPush).getByText("This browser can't show reminders.")).toBeVisible();
  await expect(card(noPush).getByText(summary)).toBeVisible();
  await expect(card(noPush).getByRole("button", { name: "Turn off reminders" })).toBeVisible();

  const iphone = await context.newPage();
  await iphone.addInitScript((ua) => Object.defineProperty(navigator, "userAgent", { get: () => ua }), IPHONE);
  await iphone.goto("/settings#reminder");
  await expect(card(iphone).getByText("Add Nowment to your Home Screen (iOS 16.4 or later)")).toBeVisible();
  await expect(card(iphone).getByRole("button", { name: "Turn off reminders" })).toBeVisible();
  expect(devices).toEqual([]);
});

test("sign-out confirms and deletes only after success", async ({ browser, baseURL }, testInfo) => {
  const email = process.env.NOWMENT_E2E_EMAIL;
  const password = process.env.NOWMENT_E2E_PASSWORD;
  test.skip(!email || !password, "needs the throwaway account's credentials");
  const context = await browser.newContext({ baseURL, viewport: testInfo.project.use.viewport, storageState: { cookies: [], origins: [] } });
  try {
    const signedIn = await context.request.post("/api/auth/sign-in", { headers: { origin: new URL(baseURL!).origin }, data: { email, password: await authSecret(email!, password!) } });
    expect(signedIn.ok(), `Sign-in failed with HTTP ${signedIn.status()}`).toBeTruthy();
    const page = await context.newPage();
    await trustDevice(page);
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
    const key = `nowment:${await userIdOf(page)}:journal:2026-09-02`;
    await seed(page, { [key]: "Synthetic unsaved writing", "nowment:theme": JSON.stringify({ appearanceMode: "dark" }) });
    const stored = () => page.evaluate((k) => ({ draft: localStorage.getItem(k), theme: localStorage.getItem("nowment:theme") !== null }), key);
    const signOut = async () => {
      await page.getByRole("button", { name: /^Account menu for / }).click();
      await page.getByRole("button", { name: "Sign out" }).click();
    };
    const dialog = page.getByRole("dialog", { name: "Sign out and lose unsaved writing?" });

    await signOut();
    await expect(dialog).toContainText("This device has unsaved writing. Signing out deletes it from this device.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(await stored()).toEqual({ draft: "Synthetic unsaved writing", theme: true });

    await page.reload();
    await signOut();
    await dialog.getByRole("button", { name: "Sign out and delete unsaved writing" }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    expect(await stored()).toEqual({ draft: null, theme: true });
  } finally {
    await context.close();
  }
});

const storageFullMessage = (): string => JSON.parse(readFileSync(join(test.info().project.testDir, "../../api/internal/postgres/testdata/storage-cap.json"), "utf8")).storageFullMessage;
const OUTDATED = "Nowment has been updated. Reload to continue. Unsaved journal and thought writing is kept on this device.";
const refuse = (status: number, code: string, message: string) => (route: Route) =>
  route.request().method() === "PUT" || route.request().method() === "POST"
    ? route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message } }) })
    : route.fallback();

test("a full account shows the server message and keeps the writing", async ({ page }) => {
  const message = storageFullMessage();
  await page.route("**/api/journal/*", refuse(413, "storage_full", message));
  await page.goto("/journal/2026-09-02");
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await expect(editor).toBeEnabled();
  await editor.fill("Synthetic text for a full account");
  await expect(page.getByRole("status").filter({ hasText: "Not saved" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry save" })).toBeVisible();
  await expect(page.locator("#status")).toHaveAttribute("data-state", "error");
  await expect(page.locator("#status")).toHaveText(message);

  await page.route("**/api/thoughts", refuse(413, "storage_full", message));
  await page.goto("/thoughts/new");
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill("Synthetic thought for a full account");
  await expect(page.getByRole("status").filter({ hasText: "Not saved" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry save" })).toBeVisible();
  await expect(page.locator("#status")).toHaveAttribute("data-state", "error");
  await expect(page.locator("#status")).toHaveText(message);
});

test("an outdated page shows the reload banner, no Retry save, and Reload runs without a dialog", async ({ page }) => {
  await page.route("**/api/journal/*", refuse(426, "client_outdated", "Nowment has been updated. Reload to continue."));
  await page.goto("/journal/2026-09-02");
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await expect(editor).toBeEnabled();
  await editor.fill("Synthetic text for an outdated page");
  const banner = page.locator(".update-banner");
  await expect(banner).toBeVisible();
  await expect(banner.locator("p")).toHaveText(OUTDATED);
  await expect(page.getByRole("button", { name: "Retry save" })).toHaveCount(0);

  const reload = banner.getByRole("button", { name: "Reload" });
  await editor.focus();
  let reached = false;
  for (let presses = 0; presses < 100 && !reached; presses++) {
    await page.keyboard.press("Tab");
    reached = await reload.evaluate((element) => element === document.activeElement);
  }
  expect(reached, "Tab reaches the Reload button").toBe(true);

  let dialogs = 0;
  page.on("dialog", (dialog) => { dialogs++; void dialog.dismiss(); });
  await Promise.all([page.waitForEvent("load"), reload.click()]);
  expect(dialogs).toBe(0);
});
