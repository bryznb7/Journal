import { expect, test } from "@playwright/test";
import backup from "./fixtures/daybook-backup.json";

test.beforeEach(async ({ request }) => {
  const response = await request.post("/api/restore", {
    headers: { origin: process.env.DAYBOOK_E2E_BASE_URL! },
    data: backup
  });
  expect(response.ok(), `Synthetic restore failed with HTTP ${response.status()}`).toBeTruthy();
});

test("shell, search, account, and mobile navigation", async ({ page }, testInfo) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main-content");
  await expect(page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: /^Account for / }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const search = page.getByRole("combobox", { name: "Search your Daybook" });
  await search.fill("Synthetic");
  const results = page.getByRole("dialog", { name: "Search results" });
  for (const group of ["Journal", "Thoughts", "Wishlist"]) await expect(results.getByRole("region", { name: group })).toBeVisible();
  await search.press("ArrowDown");
  await expect(results.getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await expect(results).toBeHidden();
  await search.fill("Synthetic");
  await results.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/journal\/2026-09-02$/);

  if (testInfo.project.name === "mobile") {
    const menu = page.getByRole("button", { name: "Menu" });
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Close navigation" }).click();
    await expect(menu).toBeFocused();
    await menu.click();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  }
});

test("journal draft recovery and thought create then update", async ({ page }) => {
  await page.goto("/journal/2026-09-02");
  const calendar = page.getByRole("group", { name: "Journal dates for 2026-09" });
  await expect(calendar.getByRole("button", { name: /2026-09-02/ })).toBeVisible();
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("group", { name: "Journal dates for 2026-08" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();

  let writes = 0;
  await page.route("**/api/journal/2026-09-02", async (route) => {
    if (route.request().method() === "PUT") { writes++; await route.abort(); }
    else await route.continue();
  });
  const editor = page.getByRole("textbox", { name: "What’s on your mind today?" });
  await editor.fill("Synthetic recovered draft");
  expect(await page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  })).toBe(true);
  await page.waitForTimeout(300);
  expect(writes).toBe(0);
  await expect(page.getByRole("button", { name: "Retry save" })).toBeVisible();
  expect(writes).toBe(1);
  page.on("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(editor).toHaveValue("Synthetic recovered draft");
  await page.unrouteAll();
  await page.getByRole("button", { name: "Retry save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved securely" }).first()).toBeVisible();

  await page.goto("/thoughts/new");
  await page.getByRole("textbox", { name: "Title (optional)" }).fill("New synthetic thought");
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill("First synthetic version");
  await expect(page).toHaveURL(/\/thoughts\/\d+$/);
  const createdURL = page.url();
  const updated = page.waitForResponse((response) => /\/api\/thoughts\/\d+$/.test(response.url()) && response.request().method() === "PUT" && response.ok());
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill("Second synthetic version");
  await updated;
  await expect(page).toHaveURL(createdURL);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Thought", exact: true })).toHaveValue("Second synthetic version");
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
  await active.getByRole("checkbox", { name: "Mark Synthetic wish search marker complete" }).check();
  await expect(active).toContainText("Completed");
  await expect(active).toBeFocused();
  await active.getByRole("button", { name: "Drop" }).click();
  await expect(active).toContainText("Dropped");
  await active.getByRole("button", { name: "Restore" }).click();
  await expect(active).toContainText("Active");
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
  await expect(page.getByRole("link", { name: "Write today" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Capture a thought" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Load older memories" })).toHaveCount(0);
});

test("settings rollback, types, backup, and confirmed restore", async ({ page, request }) => {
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

  await page.getByRole("textbox", { name: "New thought type" }).fill("Temporary sample");
  await page.getByRole("button", { name: "Add type" }).click();
  const type = page.getByRole("listitem").filter({ has: page.getByRole("textbox", { name: "Thought type Temporary sample" }) });
  await expect(type).toBeVisible();
  await type.getByRole("textbox").fill("Renamed sample");
  await type.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByRole("textbox", { name: "Thought type Renamed sample" })).toBeVisible();
  const renamed = page.getByRole("listitem").filter({ has: page.getByRole("textbox", { name: "Thought type Renamed sample" }) });
  await renamed.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Delete type" }).click();
  await expect(page.getByRole("textbox", { name: "Thought type Renamed sample" })).toHaveCount(0);

  const exported = await request.get("/api/backup");
  expect(exported.ok()).toBeTruthy();
  expect((await exported.json()).schemaVersion).toBe(4);
  let restorePosts = 0;
  await page.route("**/api/restore", async (route) => {
    if (route.request().method() === "POST") restorePosts++;
    await route.continue();
  });
  await page.getByLabel("Restore backup file").setInputFiles({ name: "synthetic.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.getByText("1 daily entries, 1 thought types, 2 thoughts, 3 wishlist items.")).toBeVisible();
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

test("desktop and mobile route comparison captures", async ({ page }, testInfo) => {
  const routes = [
    ["dashboard", "/dashboard", "#/dashboard", "Dashboard"],
    ["journal", "/journal/2026-09-02", "#/journal/2026-09-02", "Journal"],
    ["thoughts", "/thoughts", "#/thoughts", "Thoughts"],
    ["thought-editor", "/thoughts/new", "#/thoughts/new", "New thought"],
    ["wishlist", "/wishlist", "#/wishlist", "Wishlist"],
    ["memories", "/memories", "#/memories", "Memories"],
    ["settings", "/settings", "#/settings", "Settings"],
    ["account", "/account", "#/account", "Account"]
  ] as const;
  for (const [name, next, legacy, title] of routes) {
    for (const [side, url] of [["next", next], ["legacy", `/legacy/${legacy}`]] as const) {
      await page.goto(url);
      await expect(page.getByRole("heading", { name: title, level: side === "next" ? 1 : 2, exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${side} ${name} horizontal overflow`).toBe(true);
      const path = testInfo.outputPath(`${name}-${side}.png`);
      await page.screenshot({ path, fullPage: true });
      await testInfo.attach(`${name}-${side}`, { path, contentType: "image/png" });
    }
  }
});
