import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import backup from "./fixtures/daybook-backup.json";
import { localDateString } from "../lib/dates";

const JOURNAL_PROMPT = "What’s on your mind today?";
const OFFLINE = "Can't reach Daybook. Kept on this device, will retry";
const CONFLICT = "This device has unsaved text from before the latest saved version.";
const STALE_BASE = "2000-01-01T00:00:00Z";
const userIdOf = async (page: Page): Promise<string> => (await (await page.request.get("/api/auth/me")).json()).id;
const seed = (page: Page, entries: Record<string, string>) => page.evaluate((e) => { for (const [k, v] of Object.entries(e)) localStorage.setItem(k, v); }, entries);
const savedStatus = (page: Page) => page.getByRole("status").filter({ hasText: /^\s*Saved\s*$/ }).first();
const fits = async (page: Page, at: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${at} horizontal overflow`).toBe(true);
const moodGroup = (page: Page) => page.getByRole("group", { name: "Mood", exact: true });
const moodButton = (page: Page, name: string) => moodGroup(page).getByRole("button", { name, exact: true });
const putMood = async (page: Page, date: string, mood: number) => {
  const response = await page.request.put(`/api/mood/${date}`, { headers: { origin: process.env.DAYBOOK_E2E_BASE_URL! }, data: { mood } });
  expect(response.ok(), `Mood save failed with HTTP ${response.status()}`).toBeTruthy();
};

test.beforeEach(async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  const response = await page.request.post("/api/restore", {
    headers: { origin: process.env.DAYBOOK_E2E_BASE_URL! },
    data: backup
  });
  expect(response.ok(), `Synthetic restore failed with HTTP ${response.status()}`).toBeTruthy();
});

test("shell, search, account, and mobile navigation", async ({ page }, testInfo) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main-content");
  const dashboardLink = page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Home" });
  if (testInfo.project.name === "mobile") await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(dashboardLink).toHaveAttribute("aria-current", "page");
  const openAccountMenu = async () => {
    if (testInfo.project.name === "mobile") await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("button", { name: /^Account menu for / }).click();
  };
  if (testInfo.project.name === "mobile") await page.keyboard.press("Escape");
  await openAccountMenu();
  const signOut = page.getByRole("button", { name: "Sign out" });
  await expect(signOut).toBeVisible();
  expect(await signOut.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await page.getByRole("link", { name: "Account settings" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
  await page.goto("/dashboard");
  await openAccountMenu();
  await page.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const trigger = page.getByRole("button", { name: "Search your Daybook" });
  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search your Daybook" });
  const results = page.getByRole("dialog", { name: "Search" });
  await search.fill("Synthetic");
  for (const group of ["Journal entries", "Thoughts", "Wishlist"]) await expect(results.getByRole("listbox", { name: "Results" }).getByText(group, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(results).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await search.fill("Synthetic");
  await expect(results.getByText("Journal entries", { exact: true })).toBeVisible();
  await search.press("Enter");
  await expect(page).toHaveURL(/\/journal\/2026-09-02$/);

  if (testInfo.project.name === "mobile") {
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Close navigation" }).click({ position: { x: 380, y: 400 } });
    await expect(menu).toBeFocused();
    await menu.click();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  }
});

test("journal draft recovery and thought create then update", async ({ context, page }) => {
  await page.goto("/journal/2026-09-02");
  await page.getByRole("button", { name: /^Sep 2$/ }).click();
  const calendar = page.getByRole("group", { name: "Journal dates for 2026-09" });
  await expect(calendar.getByRole("button", { name: /2026-09-02/ })).toBeVisible();
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("group", { name: "Journal dates for 2026-08" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  expect(await page.locator(".page-actions button, .popover button, .calendar-day").evaluateAll(
    (elements) => elements.every((element) => element.getBoundingClientRect().height >= 44)
  )).toBe(true);
  await page.keyboard.press("Escape");
  await expect(calendar).toBeHidden();
  if (page.viewportSize()?.width === 390) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }

  // A server error is a plain failure: "Not saved" and a manual retry. A dropped connection is covered by the offline test.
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
  // A new page has an empty sessionStorage, so the draft can only come back from localStorage.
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
  const key = `daybook:${await userIdOf(page)}:thought:new`;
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
  const key = `daybook:${await userIdOf(page)}:journal:2026-09-02`;
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await expect(editor).toBeEnabled();
  await page.clock.install();
  // Paused time means only the `online` event, never the 2 s backoff timer, can bring the save back.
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

test("stale draft shows a conflict and sends nothing until the user chooses", async ({ page }) => {
  await page.goto("/dashboard");
  const key = `daybook:${await userIdOf(page)}:journal:2026-09-02`;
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
  expect(puts.map((body) => JSON.parse(body).content)).toEqual(["device text"]);
  expect(JSON.parse(puts[0]).snapshot).toBe(true);
  await expect(editor).toHaveValue("device text");
});

// The beforeEach restore clears version history, and the fixture has no 2026-09-05 to 09-07 rows.
const otherDeviceNote = (page: Page) => page.getByRole("status").filter({ hasText: "This day was also edited on another device or tab." });
const historyDialog = (page: Page) => page.getByRole("dialog", { name: "Version history" });
const otherDevice = async (page: Page, date: string) => {
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await page.goto(`/journal/${date}`);
  await editor.fill("Synthetic first version");
  await expect(savedStatus(page)).toBeVisible();
  const response = await page.request.put(`/api/journal/${date}`, { headers: { origin: process.env.DAYBOOK_E2E_BASE_URL! }, data: { content: "Synthetic other device", base: "" } });
  expect(response.ok(), `Other-device save failed with HTTP ${response.status()}`).toBeTruthy();
  await editor.fill("Synthetic this device");
  await expect(otherDeviceNote(page)).toBeVisible();
};

test("version history lists, restores and reopens", async ({ page }) => {
  await otherDevice(page, "2026-09-05");
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  const dialog = historyDialog(page);
  await otherDeviceNote(page).getByRole("button", { name: "View" }).click();
  await expect(dialog.locator("pre")).toHaveText(["Synthetic other device", "Synthetic first version"]);
  await dialog.getByRole("listitem").filter({ hasText: "Synthetic other device" }).getByRole("button", { name: /^Restore version/ }).click();
  await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Restore", exact: true }).click();
  // The dialog closes only after the restore save settles.
  await expect(dialog).toBeHidden();
  await expect(editor).toHaveValue("Synthetic other device");
  await expect(savedStatus(page)).toBeVisible();
  await expect(editor).toBeFocused();
  await page.getByRole("button", { name: "Version history", exact: true }).click();
  await expect(dialog.locator("pre").first()).toHaveText("Synthetic this device");
});

test("load the other text and dismiss", async ({ page }) => {
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  await otherDevice(page, "2026-09-06");
  await otherDeviceNote(page).getByRole("button", { name: "Load the other text" }).click();
  await expect(editor).toHaveValue("Synthetic other device");
  await expect(otherDeviceNote(page)).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Please confirm" })).toHaveCount(0);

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
  await expect(historyDialog(page).locator("pre")).toHaveCount(2);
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

  await page.getByRole("button", { name: "Version history", exact: true }).click();
  const restores = dialog.getByRole("button", { name: /^Restore version/ });
  await expect(restores).toHaveCount(2);
  for (const restore of await restores.all()) await expect(restore).toBeDisabled();
  await expect(dialog.getByText("Restore is available once this day's text is saved.")).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();

  await page.route("**/api/journal/versions/**", (route) => route.fulfill({ status: 500, json: { error: { code: "x", message: "x" } } }));
  await page.getByRole("button", { name: "Version history", exact: true }).click();
  const failed = dialog.getByRole("alert").filter({ hasText: "Unable to load versions." });
  await expect(failed).toBeVisible();
  await page.unroute("**/api/journal/versions/**");
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.locator("pre")).toHaveCount(2);
});

test("copy and delete history", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await otherDevice(page, "2026-09-05");
  const dialog = historyDialog(page);
  const empty = dialog.getByText("No earlier versions yet.");
  await page.getByRole("button", { name: "Version history", exact: true }).click();
  await dialog.getByRole("button", { name: /^Copy version 1 of 2/ }).click();
  await expect(dialog.getByText("Copied.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Synthetic other device");

  await dialog.getByRole("button", { name: "Delete history for this day" }).click();
  await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Delete history", exact: true }).click();
  await expect(empty).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Version history", exact: true }).click();
  await expect(empty).toBeVisible();
});

test("the word count and save status stay in view while writing on a phone", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "checks the phone layout");
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/journal/2026-09-02");
  await page.getByRole("textbox", { name: JOURNAL_PROMPT }).fill(Array.from({ length: 8 }, (_, i) => `Synthetic paragraph ${i + 1} about the day.`).join("\n\n"));
  await expect(savedStatus(page)).toBeInViewport();
  await expect(page.getByText(/^\d+ words?$/)).toBeInViewport();
});

test("offline, conflict and unsaved writing notices fit the phone width", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "checks the 390 px layout");
  await page.goto("/dashboard");
  const prefix = `daybook:${await userIdOf(page)}:journal:`;
  // The 2026-09-01 draft is never opened, so the shell lists it on every other page.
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

  await page.goto("/thoughts/new");
  await expect(shellNotice).toBeVisible();
  await fits(page, "new thought");
  await context.setOffline(true);
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill("Synthetic offline phone thought");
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
  await expect(page.getByRole("heading", { name: "Thoughts from this day" })).toBeVisible();
  await expect(page.locator(`a[href="/thoughts/${id}"]`)).toBeVisible();

  const loaded = page.waitForResponse(isDayThoughts);
  await page.goto(`/journal/${yesterday}`);
  await loaded;
  await expect(page.getByRole("heading", { name: "Thoughts from this day" })).toHaveCount(0);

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
  await expect(page.getByText("Tags in this thought")).toBeVisible();
  const saved = page.waitForResponse((response) => /\/api\/thoughts\/\d+$/.test(response.url()) && response.request().method() === "PUT" && response.ok());
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill("Plan the sprint #work now");
  await saved;

  await page.goto("/thoughts");
  await page.getByRole("button", { name: "Search for #work" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(dialog.getByRole("combobox", { name: "Search your Daybook" })).toHaveValue("#work");
  await expect(dialog.getByRole("option", { name: /Hashtag synthetic thought/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Wishlist" })).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Search your Daybook" }).focus();
  const count = await dialog.locator("input, button:not([disabled])").count();
  for (let index = 0; index < count; index += 1) await page.keyboard.press("Tab");
  await expect(dialog.getByRole("combobox", { name: "Search your Daybook" })).toBeFocused();
});

test("search filters", async ({ page }) => {
  const urls: URL[] = [];
  await page.route("**/api/search?*", (route) => {
    urls.push(new URL(route.request().url()));
    route.fulfill({ json: { journal: [], thoughts: [], wishlist: [], more: { journal: true, thoughts: false, wishlist: false } } });
  });
  await page.goto("/dashboard");
  const trigger = page.getByRole("button", { name: "Search your Daybook" });
  const dialog = page.getByRole("dialog", { name: "Search" });
  const search = page.getByRole("combobox", { name: "Search your Daybook" });
  await trigger.click();
  await search.fill("walk");
  await dialog.getByRole("button", { name: "Thoughts", exact: true }).click();
  await dialog.getByRole("button", { name: "Past month" }).click();
  await expect.poll(() => urls.at(-1)?.searchParams.get("section")).toBe("thoughts");
  expect(urls.at(-1)?.searchParams.get("from")).toBeTruthy();
  expect(urls.at(-1)?.searchParams.get("timeZone")).toBeTruthy();
  await dialog.getByRole("button", { name: "All", exact: true }).click();
  await expect(dialog.getByText("Date and tag filters don’t apply to the wishlist.")).toBeVisible();
  await dialog.getByRole("option", { name: /Show all journal results/ }).click();
  await expect(dialog).toBeVisible();
  await expect.poll(() => urls.at(-1)?.searchParams.get("section")).toBe("journal");
  await expect(dialog.getByText("Showing the first 50 – refine your search.")).toBeVisible();
  await page.keyboard.press("Escape");
  await trigger.click();
  urls.length = 0;
  await search.fill("walk");
  await expect.poll(() => urls.length).toBeGreaterThan(0);
  expect([...urls[0].searchParams.keys()]).toEqual(["q"]);
});

test("prompt shuffle carries from dashboard to journal", async ({ page }) => {
  await page.goto("/dashboard");
  const prompt = page.locator(".hero-prompt");
  const before = (await prompt.textContent()) ?? "";
  const todayHref = await page.locator(".hero-actions a").first().getAttribute("href");
  await page.getByRole("button", { name: "Different prompt" }).click();
  await expect(prompt).not.toHaveText(before);
  const shuffled = (await prompt.textContent()) ?? "";
  await page.goto(todayHref!);
  await expect(page.locator(".prompt p")).toHaveText(shuffled);
});

test("wishlist dialog, tabs, and quick actions", async ({ page }) => {
  await page.goto("/wishlist?new=1");
  const dialog = page.getByRole("dialog", { name: "New wishlist item" });
  await expect(dialog.getByRole("textbox", { name: "Title" })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Title" }).fill("Fresh synthetic wish");
  await dialog.getByRole("button", { name: "Add item" }).click();
  const fresh = page.getByRole("article", { name: "Fresh synthetic wish" });
  await expect(fresh).toBeVisible();
  await expect(fresh).toBeFocused();

  const all = page.getByRole("tab", { name: /^All/ });
  await all.focus();
  await all.press("End");
  await expect(page.getByRole("tab", { name: /^Dropped/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: /^Dropped/ }).press("Home");
  await expect(all).toHaveAttribute("aria-selected", "true");
  await all.press("ArrowRight");
  await expect(page.getByRole("tab", { name: /^Active/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: /^Active/ }).press("Home");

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
  await active.getByRole("checkbox", { name: "Mark Synthetic wish search marker complete" }).check();
  await pendingRefresh;
  await expect(active.locator(".wishlist-state")).toHaveText("Completed");
  const refreshed = page.waitForResponse((response) => response.url().endsWith("/api/wishlist") && response.request().method() === "GET" && response.ok());
  releaseRefresh();
  await refreshed;
  await expect(active).toBeFocused();
  await active.getByRole("button", { name: "Drop" }).click();
  await expect(active.locator(".wishlist-state")).toHaveText("Dropped");
  await active.getByRole("button", { name: "Restore" }).click();
  await expect(active.locator(".wishlist-state")).toHaveText("Active");
});

test("wishlist dialog stays open and cannot cancel or delete during a held save", async ({ page }) => {
  await page.goto("/wishlist");
  const item = page.getByRole("article", { name: "Synthetic wish search marker" });
  await item.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit wishlist item" });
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
  await expect(dialog.getByRole("button", { name: "Delete item" })).toBeDisabled();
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
  await item.getByRole("checkbox", { name: "Mark Synthetic wish search marker complete" }).check();
  await pendingQuickAction;
  await item.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit wishlist item" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Edited after completion");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  releaseQuickAction();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[1].title).toBe("Edited after completion");
  expect(writes[1].completedAt).toBe(writes[0].completedAt);
  await page.reload();
  await expect(page.getByRole("article", { name: "Edited after completion" }).locator(".wishlist-state")).toHaveText("Completed");
});

test("on this day card", async ({ page }) => {
  const card = page.locator("section.s-memories");
  await page.route("**/api/memories/on-this-day*", (route) => route.fulfill({ json: { items: [] } }));
  await page.goto("/dashboard");
  await expect(card.getByRole("heading", { name: "On this day" })).toBeVisible();
  await expect(card.getByText("Nothing from this day in earlier years yet.")).toBeVisible();
  await card.getByRole("link", { name: "All memories" }).click();
  await expect(page).toHaveURL(/\/memories$/);

  const today = localDateString();
  const past = (years: number) => `${Number(today.slice(0, 4)) - years}${today.slice(4)}`;
  const items = [
    { kind: "journal", date: past(1), occurredOn: past(1), excerpt: "Synthetic one", wordCount: 2 },
    { kind: "thought", id: 901, occurredOn: past(2), createdAt: `${past(2)}T10:00:00.000Z`, title: "Synthetic two", typeName: "Sample", excerpt: "Two" },
    { kind: "journal", date: past(3), occurredOn: past(3), excerpt: "Synthetic three", wordCount: 2 },
    { kind: "journal", date: past(4), occurredOn: past(4), excerpt: "Synthetic four", wordCount: 2 },
  ];
  await page.unroute("**/api/memories/on-this-day*");
  await page.route("**/api/memories/on-this-day*", (route) => route.fulfill({ json: { items } }));
  await page.goto("/dashboard");
  const rows = card.locator("ul.list li");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).locator(`a[href="/journal/${past(1)}"]`)).toContainText("One year ago");
  await expect(rows.nth(1).locator('a[href="/thoughts/901"]')).toContainText("2 years ago");
  await expect(rows.nth(2).locator(`a[href="/journal/${past(3)}"]`)).toContainText("3 years ago");
  const more = card.getByRole("button", { name: "Show all 4" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(3).locator(`a[href="/journal/${past(4)}"]`)).toContainText("4 years ago");
  await expect(card.getByRole("button", { name: "Show fewer" })).toHaveAttribute("aria-expanded", "true");
});

test("memories pagination moves focus and ends cleanly", async ({ page }) => {
  let pages = 0;
  await page.route("**/api/memories?*", async (route) => {
    pages++;
    await route.fulfill({ json: pages === 1
      ? { items: [{ kind: "journal", date: "2026-09-02", occurredOn: "2026-09-02", excerpt: "Synthetic journal", wordCount: 2 }], nextCursor: "synthetic-cursor" }
      : { items: [{ kind: "thought", id: 1, occurredOn: "2026-09-01", createdAt: "2026-09-01T10:00:00.000Z", title: "Older synthetic thought", typeName: "Sample", excerpt: "Older" }], nextCursor: null } });
  });
  await page.goto("/memories");
  await page.getByRole("button", { name: "Load older memories" }).click();
  await expect(page.getByRole("heading", { name: /September 1, 2026/ })).toBeFocused();
  await expect(page.getByRole("button", { name: "Load older memories" })).toHaveCount(0);
  expect(pages).toBe(2);
});

test("memories empty first page offers new writing and no pagination", async ({ page }) => {
  await page.route("**/api/memories?*", (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  await page.goto("/memories");
  await expect(page.getByRole("heading", { name: "Your memories will gather here." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Write today", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Capture a thought" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Load older memories" })).toHaveCount(0);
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
  await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Delete type" }).click();
  await expect(dialog.getByRole("textbox", { name: "Thought type Renamed sample" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Manage types" })).toBeFocused();
});

test("settings rollback, backup, and confirmed restore", async ({ page }) => {
  await putMood(page, "2026-09-03", 4);
  await page.goto("/settings");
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

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export backup" }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(exported.schemaVersion).toBe(5);
  expect(exported.moods).toContainEqual(expect.objectContaining({ date: "2026-09-03", mood: 4 }));
  for (const key of ["dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"] as const) {
    expect(exported[key]).toHaveLength(backup[key].length);
  }
  let restorePosts = 0;
  await page.route("**/api/restore", async (route) => {
    if (route.request().method() === "POST") restorePosts++;
    await route.continue();
  });
  await page.getByLabel("Restore backup file").setInputFiles({ name: "synthetic.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.getByText("1 daily entries, 1 thought types, 2 thoughts, 3 wishlist items, 0 moods.")).toBeVisible();
  await page.getByRole("button", { name: "Restore backup", exact: true }).click();
  await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog", { name: "Please confirm" })).toHaveCount(0);
  expect(restorePosts).toBe(0);
  await page.getByRole("button", { name: "Restore backup", exact: true }).click();
  await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Restore backup" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored 1 daily entries" }).first()).toBeVisible();
  expect(restorePosts).toBe(1);
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
});

test("markdown export downloads the whole journal", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Load entries" }).click();
  await expect(page.getByLabel("Year")).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Markdown" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("daybook-journal-all.md");
  expect((await readFile(await download.path(), "utf8")).startsWith("# Daybook journal")).toBe(true);
});

test("weekly review", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Review your week" }).click();
  await expect(page).toHaveURL(/\/week$/);
  await expect(page.getByRole("heading", { name: "Your week" })).toBeVisible();
  for (const label of ["Days written", "Words", "Thoughts captured", "Goals due or overdue"]) await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
});

test("year in review", async ({ page }) => {
  const year = new Date().getFullYear();
  await page.goto(`/year/${year}`);
  await expect(page.getByRole("heading", { name: `${year} in review` })).toBeVisible();
  await expect(page.getByRole("link", { name: "Next year" })).toHaveCount(0);
  await page.getByRole("link", { name: "Previous year" }).click();
  await expect(page).toHaveURL(new RegExp(`/year/${year - 1}$`));
  await page.goto("/year/abc");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found." })).toBeVisible();
});

// The beforeEach restore posts a v4 fixture, which clears every mood.
const moodFailure = { status: 500, json: { error: { code: "x", message: "x" } } };
const moodLoaded = (page: Page, date: string) => page.waitForResponse((r) => r.url().includes(`/api/mood?from=${date}&to=${date}`));

test("mood is set, kept and cleared from the journal", async ({ page }) => {
  let journalPuts = 0;
  let moodRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes("/api/journal/")) journalPuts++;
    if (request.url().includes("/api/mood/")) moodRequests++;
  });
  const editor = page.getByRole("textbox", { name: JOURNAL_PROMPT });
  let loaded = moodLoaded(page, "2026-09-05");
  await page.goto("/journal/2026-09-05");
  await expect(editor).toBeEnabled();
  await loaded;
  const text = await editor.inputValue();
  expect(text).toBe("");

  const put = page.waitForResponse((r) => r.url().endsWith("/api/mood/2026-09-05") && r.request().method() === "PUT");
  await moodButton(page, "Good").click();
  expect((await put).request().postDataJSON()).toEqual({ mood: 4 });
  await expect(moodButton(page, "Good")).toHaveAttribute("aria-pressed", "true");
  expect(journalPuts).toBe(0);

  await page.reload();
  await expect(moodButton(page, "Good")).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toHaveValue(text);

  const before = moodRequests;
  await moodButton(page, "Good").click();
  await page.waitForTimeout(500);
  expect(moodRequests).toBe(before);
  await expect(moodButton(page, "Good")).toHaveAttribute("aria-pressed", "true");

  const cleared = page.waitForResponse((r) => r.url().endsWith("/api/mood/2026-09-05") && r.request().method() === "DELETE");
  await moodButton(page, "Clear").click();
  await cleared;
  loaded = moodLoaded(page, "2026-09-05");
  await page.reload();
  await loaded;
  await expect(moodGroup(page).locator('[aria-pressed="true"]')).toHaveCount(0);
  await expect(moodButton(page, "Clear")).toHaveCount(0);
});

test("today's mood shows on the dashboard and week", async ({ page }) => {
  const today = localDateString();
  const daysWritten = page.getByRole("region", { name: "This week" }).locator("div").filter({ hasText: "Days written" }).locator("strong");
  await page.goto("/week");
  await expect(daysWritten).toBeVisible();
  const written = await daysWritten.textContent();

  await putMood(page, today, 4);
  await page.goto("/dashboard");
  await expect(moodButton(page, "Good")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/week");
  await expect(page.locator(`a[href="/journal/${today}"] .note`)).toHaveText(/^Good · /);
  await expect(daysWritten).toHaveText(written!);
});

test("year mood card", async ({ page }) => {
  const today = localDateString();
  const day = new Date(`${today}T00:00:00Z`);
  const weekday = day.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const month = day.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  await putMood(page, today, 4);
  await page.goto(`/year/${today.slice(0, 4)}`);
  const card = page.locator("section.card").filter({ has: page.getByRole("heading", { name: "Mood", exact: true }) });
  await expect(card.getByText("1 day rated")).toBeVisible();
  await expect(card.getByText("By weekday", { exact: true })).toBeVisible();
  await expect(card.getByText("By month", { exact: true })).toBeVisible();
  for (const [name, label] of [[/^Average mood by weekday/, weekday], [/^Average mood by month/, month]] as const) {
    await expect(card.getByRole("img", { name })).toBeVisible();
    await expect(card.locator("figure").filter({ has: page.getByRole("img", { name }) }).locator(".bars-labels span").filter({ hasText: label })).toContainText("4.0");
  }
});

test("mood save failure rolls back", async ({ page }) => {
  await page.route("**/api/mood/**", (r) => r.request().method() === "PUT" ? r.fulfill(moodFailure) : r.continue());
  const loaded = moodLoaded(page, "2026-09-05");
  await page.goto("/journal/2026-09-05");
  await loaded;
  await moodButton(page, "Great").click();
  await expect(page.locator("#status")).toContainText("Couldn't save mood.");
  await expect(moodGroup(page).locator('[aria-pressed="true"]')).toHaveCount(0);
});

test("mood picker fits the phone width", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "checks the 390 px layout");
  const today = localDateString();
  const loaded = moodLoaded(page, today);
  await page.goto(`/journal/${today}`);
  await loaded;
  const put = page.waitForResponse((r) => r.url().endsWith(`/api/mood/${today}`) && r.request().method() === "PUT");
  await moodButton(page, "Good").click();
  await put;
  await expect(moodButton(page, "Clear")).toBeVisible();
  await fits(page, "journal mood picker");

  await page.goto("/dashboard");
  await expect(moodButton(page, "Good")).toHaveAttribute("aria-pressed", "true");
  await expect(moodButton(page, "Clear")).toBeVisible();
  await fits(page, "dashboard mood picker");
});

test("mood-only year and failed mood load", async ({ page }) => {
  const year = new Date().getFullYear() - 1;
  const card = page.locator("section.card").filter({ has: page.getByRole("heading", { name: "Mood", exact: true }) });
  await putMood(page, `${year}-06-01`, 4);
  await page.goto(`/year/${year}`);
  await expect(page.getByText(`No entries in ${year}.`)).toBeVisible();
  await expect(card.getByText("1 day rated")).toBeVisible();

  await page.route("**/api/mood?**", (r) => r.fulfill(moodFailure));
  await page.reload();
  await expect(page.getByText(`No entries in ${year}.`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mood", exact: true })).toHaveCount(0);
});

test("desktop and mobile route captures", async ({ page }, testInfo) => {
  const routes = [
    ["dashboard", "/dashboard", "Home"],
    ["journal", "/journal/2026-09-02", "Wednesday, September 2"],
    ["thoughts", "/thoughts", "Thoughts"],
    ["thought-editor", "/thoughts/new", "New thought"],
    ["wishlist", "/wishlist", "Wishlist"],
    ["memories", "/memories", "Memories"],
    ["settings", "/settings", "Settings"],
    ["account", "/account", "Account"]
  ] as const;
  for (const [name, url, title] of routes) {
    await page.goto(url);
    await expect(page.getByRole("heading", { name: title, level: 1, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} horizontal overflow`).toBe(true);
    if (name === "settings") expect((await page.locator('label[for="birth-date"]').boundingBox())?.width, `${name} birth-date label width`).toBeGreaterThan(100);
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(name, { path, contentType: "image/png" });
  }
});

// sw.js leaves /api/ requests to the network, so page and context routes still see them; no serviceWorkers: "block" needed.
// The glob "**/api/reminder" does not match "/api/reminder/device", so the device route is never stubbed by accident.
const reminder = (over = {}) => ({ time: null, timeZone: null, devices: 0, thisDevice: false, publicKey: null, ...over });
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const deviceRequests = (on: Page | BrowserContext) => {
  const seen: string[] = [];
  on.on("request", (request) => { if (new URL(request.url()).pathname === "/api/reminder/device") seen.push(request.method()); });
  return seen;
};

test("reminder card states and retry", async ({ context, page }) => {
  // Headless Chromium reports Notification.permission as "denied" even after grantPermissions, so stub the undecided state the card must treat as ready.
  await context.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "default" }));
  const devices = deviceRequests(page);
  let answer: { status: number; json: unknown } = { status: 200, json: reminder() };
  await page.route("**/api/reminder", (route) => route.fulfill(answer));
  await page.goto("/settings");
  const card = page.getByRole("region", { name: "Daily reminder" });
  await expect(card.getByText("Reminders aren't set up on this server yet.")).toBeVisible();
  const headings = await page.getByRole("heading", { level: 2 }).allTextContents();
  expect(headings[headings.indexOf("Life in weeks") + 1]).toBe("Daily reminder");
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
  expect(devices).toEqual([]);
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

  await page.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "denied" }));
  await page.goto("/settings");
  await expect(card(page).getByText("Notifications are blocked for Daybook.")).toBeVisible();
  await expect(card(page).getByText(summary)).toBeVisible();
  await card(page).getByRole("button", { name: "Turn off reminders" }).click();
  await expect(page.locator("#status")).toContainText("Reminder turned off.");
  expect(methods).toContain("DELETE");
  await expect(card(page).getByText(summary)).toHaveCount(0);

  on = true;
  const noPush = await context.newPage();
  await noPush.addInitScript(() => { delete (window as { PushManager?: unknown }).PushManager; });
  await noPush.goto("/settings");
  await expect(card(noPush).getByText("This browser can't show reminders.")).toBeVisible();
  await expect(card(noPush).getByText(summary)).toBeVisible();
  await expect(card(noPush).getByRole("button", { name: "Turn off reminders" })).toBeVisible();

  const iphone = await context.newPage();
  await iphone.addInitScript((ua) => Object.defineProperty(navigator, "userAgent", { get: () => ua }), IPHONE);
  await iphone.goto("/settings");
  await expect(card(iphone).getByText("Add Daybook to your Home Screen (iOS 16.4 or later)")).toBeVisible();
  await expect(card(iphone).getByRole("button", { name: "Turn off reminders" })).toBeVisible();
  expect(devices).toEqual([]);
});

// Keep last: it signs a session out.
test("sign-out confirms and deletes only after success", async ({ browser, baseURL }, testInfo) => {
  const email = process.env.DAYBOOK_E2E_EMAIL;
  const password = process.env.DAYBOOK_E2E_PASSWORD;
  test.skip(!email || !password, "needs the throwaway account's credentials");
  // Sign-out revokes the session it runs in, so this test signs in a session of its own.
  const context = await browser.newContext({ baseURL, viewport: testInfo.project.use.viewport, storageState: { cookies: [], origins: [] } });
  try {
    const signedIn = await context.request.post("/api/auth/sign-in", { headers: { origin: new URL(baseURL!).origin }, data: { email, password } });
    expect(signedIn.ok(), `Sign-in failed with HTTP ${signedIn.status()}`).toBeTruthy();
    const page = await context.newPage();
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
    const key = `daybook:${await userIdOf(page)}:journal:2026-09-02`;
    await seed(page, { [key]: "Synthetic unsaved writing", "daybook:theme": JSON.stringify({ appearanceMode: "dark" }) });
    const stored = () => page.evaluate((k) => ({ draft: localStorage.getItem(k), theme: localStorage.getItem("daybook:theme") !== null }), key);
    const signOut = async () => {
      if (testInfo.project.name === "mobile") await page.getByRole("button", { name: "Menu", exact: true }).click();
      await page.getByRole("button", { name: /^Account menu for / }).click();
      await page.getByRole("button", { name: "Sign out" }).click();
    };
    const dialog = page.getByRole("dialog", { name: "Please confirm" });

    await signOut();
    await expect(dialog).toContainText("This device has unsaved writing. Signing out deletes it from this device.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(await stored()).toEqual({ draft: "Synthetic unsaved writing", theme: true });

    // A reload starts from a closed menu on both projects.
    await page.reload();
    await signOut();
    await dialog.getByRole("button", { name: "Sign out and delete unsaved writing" }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    expect(await stored()).toEqual({ draft: null, theme: true });
  } finally {
    await context.close();
  }
});
