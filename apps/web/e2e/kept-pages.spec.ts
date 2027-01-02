import { createServer, request as send, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser, Page } from "@playwright/test";
import { localDateString } from "../lib/dates";
import backup from "./fixtures/nowment-backup.json";
import { expect, readDay, restoreBackup, saveDay, test, trustDevice } from "./journal";

const DAY = "2026-09-02";
const OTHER_DAY = "2026-09-01";
const FIRST = "Synthetic journal search marker.";
const GOAL = "Synthetic wish search marker";
const THOUGHT = "Synthetic thought search marker";

const editor = (page: Page) => page.locator("#journal-content");
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: new RegExp(`^${name}`) });
const home = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const saved = (page: Page) => expect(page.getByRole("status").filter({ hasText: /^\s*Saved\s*$/ }).first()).toBeVisible();
const checking = (page: Page) => page.getByRole("status").filter({ hasText: "Checking for changes…" });
const previousDay = (page: Page) => page.getByRole("link", { name: /^Previous day/ }).click();
const nextDay = (page: Page) => page.getByRole("link", { name: /^Next day/ }).click();
const onDay = async (page: Page, date: string) => {
  await expect(page).toHaveURL(new RegExp(`/journal/${date}$`));
  await expect(editor(page)).toBeEnabled();
};
const settle = (page: Page) => page.waitForLoadState("networkidle");

async function openAhead(page: Page, path: string) {
  await page.goto(path);
  await expect(tab(page, "Journal")).toHaveAttribute("href", /^\/journal\/\d{4}-\d{2}-\d{2}$/);
  await settle(page);
}

async function seeDayThenLeave(page: Page) {
  await openAhead(page, `/journal/${DAY}`);
  await onDay(page, DAY);
  await previousDay(page);
  await onDay(page, OTHER_DAY);
  await settle(page);
}

async function seeHomeThenLeave(page: Page) {
  await openAhead(page, "/dashboard");
  await expect(home(page, "Your year")).toBeVisible();
  await settle(page);
  await tab(page, "Goals").click();
  await expect(page.getByRole("heading", { level: 1, name: "Goals" })).toBeFocused();
  await settle(page);
}

async function holdReads(page: Page) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    if (route.request().method() === "GET") await held;
    await route.fallback();
  });
  return release;
}

const moreProgress = (page: Page) => page.getByRole("group", { name: `Progress for ${GOAL}` }).getByRole("button").last().click();
const goalSaved = (page: Page) => page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/api/wishlist/"));

const withSecondBrowser = async (browser: Browser, baseURL: string | undefined, run: (page: Page) => Promise<void>) => {
  const context = await browser.newContext({ baseURL, storageState: process.env.NOWMENT_E2E_STORAGE_STATE });
  try {
    const page = await context.newPage();
    await trustDevice(page);
    await run(page);
  } finally {
    await context.close();
  }
};

async function everShown(page: Page, text: string, act: () => Promise<void>) {
  await page.evaluate((wanted) => {
    const store = window as unknown as { __seen: boolean; __watch: boolean };
    store.__seen = false;
    store.__watch = true;
    const look = () => {
      const value = document.querySelector<HTMLTextAreaElement>("#journal-content")?.value ?? "";
      if (`${value}\n${document.querySelector("main")?.textContent}`.includes(wanted)) store.__seen = true;
      if (store.__watch) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, text);
  await act();
  return page.evaluate(() => {
    const store = window as unknown as { __seen: boolean; __watch: boolean };
    store.__watch = false;
    return store.__seen;
  });
}

test.describe("pages shown from what was last loaded", () => {
  test.use({ serviceWorkers: "block" });
  test.beforeEach(async ({ request }) => restoreBackup(request));

  test("a day seen before shows its text while the server has not answered, and takes writing only after", async ({ page }, testInfo) => {
    await seeDayThenLeave(page);
    await page.evaluate(() => {
      const store = window as unknown as { __shift: number };
      store.__shift = 0;
      new PerformanceObserver((list) => { for (const entry of list.getEntries() as (PerformanceEntry & { value: number })[]) store.__shift += entry.value; }).observe({ type: "layout-shift" });
    });
    const release = await holdReads(page);
    await nextDay(page);
    await expect(editor(page)).toHaveValue(FIRST);
    await expect(editor(page)).toBeDisabled();
    await expect(checking(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "History" })).toBeDisabled();
    await expect(page.locator("[inert]").getByText("Add place")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("day-checking.png"), fullPage: true });
    await page.evaluate(() => scrollTo(0, 40));
    const before = await page.evaluate(() => ({ top: scrollY, shift: (window as unknown as { __shift: number }).__shift }));
    release();
    await onDay(page, DAY);
    await settle(page);
    await expect(checking(page)).toHaveCount(0);
    await expect(page.locator("[inert]")).toHaveCount(0);
    await expect(editor(page)).toHaveValue(FIRST);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    const after = await page.evaluate(() => ({ top: scrollY, shift: (window as unknown as { __shift: number }).__shift }));
    expect(after.top).toBe(before.top);
    expect(after.shift - before.shift).toBeLessThan(0.02);
    await editor(page).fill("Written after the check.");
    await saved(page);
    await expect(page.getByText(/also edited on another device/)).toHaveCount(0);
  });

  test("Home shows everything it last showed while the server has not answered", async ({ page }, testInfo) => {
    await saveDay(page.request, localDateString(), "Synthetic words for today");
    await seeHomeThenLeave(page);
    const release = await holdReads(page);
    await tab(page, "Home").click();
    await expect(home(page, "Your year")).toBeVisible();
    await expect(home(page, "Goals")).toContainText(GOAL);
    await expect(home(page, "Latest thoughts")).toContainText(THOUGHT);
    await expect(editor(page)).toHaveValue("Synthetic words for today");
    await expect(editor(page)).toBeDisabled();
    await expect(checking(page)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("home-checking.png"), fullPage: true });
    release();
    await expect(editor(page)).toBeEnabled();
    await expect(checking(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeFocused();
  });

  for (const moved of [true, false]) {
    test(`the first Home visit ${moved ? "leaves the focus where the person moved it" : "still puts the caret in the leaf on a desktop"}`, async ({ page, viewport }) => {
      const today = localDateString();
      await saveDay(page.request, today, "Synthetic words for today");
      await openAhead(page, `/journal/${today}`);
      await onDay(page, today);
      const release = await holdReads(page);
      await tab(page, "Home").click();
      await expect(editor(page)).toHaveValue("Synthetic words for today");
      const link = page.getByRole("link", { name: "Open full page" });
      if (moved) await link.focus();
      release();
      await expect(editor(page)).toBeEnabled();
      await settle(page);
      if (moved) await expect(link).toBeFocused();
      else if ((viewport?.width ?? 0) > 1000) await expect(editor(page)).toBeFocused();
    });
  }

  test("a day changed in another browser is replaced before it can be written on, and no text is lost", async ({ page, browser, baseURL, request }) => {
    await seeDayThenLeave(page);
    await withSecondBrowser(browser, baseURL, async (other) => {
      await other.goto(`/journal/${DAY}`);
      await onDay(other, DAY);
      await editor(other).fill("Changed in the other browser.");
      await saved(other);
    });
    const release = await holdReads(page);
    await nextDay(page);
    await expect(editor(page)).toHaveValue(FIRST);
    await expect(editor(page)).toBeDisabled();
    await page.keyboard.type("typed before the answer");
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":journal:")))).toEqual([]);
    release();
    await onDay(page, DAY);
    await expect(editor(page)).toHaveValue("Changed in the other browser.");
    await editor(page).press("ControlOrMeta+End");
    await page.keyboard.type(" And here.");
    await saved(page);
    await expect(page.getByText(/also edited on another device/)).toHaveCount(0);
    expect(await readDay(request, DAY)).toBe("Changed in the other browser. And here.");
  });

  test("a goal and a thought changed in another browser are replaced on Home", async ({ page, browser, baseURL }) => {
    await seeHomeThenLeave(page);
    await withSecondBrowser(browser, baseURL, async (other) => {
      await other.goto("/wishlist");
      const sent = goalSaved(other);
      await moreProgress(other);
      await sent;
      await other.goto("/dashboard");
      await expect(home(other, "Goals")).toContainText("30%");
      await home(other, "Latest thoughts").getByRole("link", { name: new RegExp(THOUGHT) }).click();
      await other.locator("#thought-title").fill("Renamed in the other browser");
      await expect(other.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();
    });
    const release = await holdReads(page);
    await tab(page, "Home").click();
    await expect(home(page, "Goals")).toContainText("25%");
    release();
    await expect(home(page, "Goals")).toContainText("30%");
    await expect(home(page, "Latest thoughts")).toContainText("Renamed in the other browser");
    await expect(home(page, "Latest thoughts")).not.toContainText(THOUGHT);
  });

  test("a day with a draft on this device waits for the server as before", async ({ page }) => {
    await seeDayThenLeave(page);
    await page.evaluate((day) => {
      const key = `nowment:${localStorage.getItem("nowment:offline-user")}:journal:${day}`;
      localStorage.setItem(key, "A draft from another tab.");
      localStorage.setItem(`${key}:base`, "2020-01-01T00:00:00.000Z");
    }, DAY);
    let release!: () => void;
    const shown = await everShown(page, FIRST, async () => {
      release = await holdReads(page);
      await nextDay(page);
      await expect(page).toHaveURL(new RegExp(`/journal/${DAY}$`));
      await expect(page.getByRole("status").filter({ hasText: "Loading journal…" }).first()).toBeVisible();
      await page.waitForTimeout(300);
    });
    expect(shown).toBe(false);
    release();
    await expect(page.getByText("A draft from another tab.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Use this device's text" }).or(page.getByRole("button", { name: /^Use this device/ }))).toBeVisible();
  });

  test("the person's own writing, goal, thought and place are never shown undone", async ({ page }) => {
    await seeDayThenLeave(page);
    await nextDay(page);
    await onDay(page, DAY);
    await editor(page).fill("My newer text.");
    await saved(page);
    await settle(page);
    await previousDay(page);
    await onDay(page, OTHER_DAY);
    const free = await holdReads(page);
    expect(await everShown(page, FIRST, async () => {
      await nextDay(page);
      await expect(editor(page)).toHaveValue("My newer text.");
      free();
      await onDay(page, DAY);
    })).toBe(false);
    await page.getByRole("button", { name: "Add place" }).click();
    await page.getByLabel(/^Place name/).fill("Synthetic harbour");
    await page.getByRole("button", { name: "Save place" }).click();
    await expect(page.getByRole("button", { name: /Synthetic harbour/ })).toBeVisible();
    await previousDay(page);
    await onDay(page, OTHER_DAY);
    await settle(page);
    await nextDay(page);
    await onDay(page, DAY);
    await expect(page.getByRole("button", { name: /Synthetic harbour/ })).toBeVisible();

    await seeHomeThenLeave(page);
    await moreProgress(page);
    await expect(page.getByText("30%").first()).toBeVisible();
    const release = await holdReads(page);
    const sent = goalSaved(page);
    expect(await everShown(page, "25%", async () => {
      await tab(page, "Home").click();
      await expect(page.getByRole("status").filter({ hasText: "Loading" }).first()).toBeVisible();
      await sent;
      release();
      await expect(home(page, "Goals")).toContainText("30%");
    })).toBe(false);

    await seeHomeThenLeave(page);
    await tab(page, "Home").click();
    await home(page, "Latest thoughts").getByRole("link", { name: new RegExp(THOUGHT) }).click();
    await page.locator("#thought-title").fill("My renamed thought");
    await expect(page.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();
    expect(await everShown(page, THOUGHT, async () => {
      await tab(page, "Home").click();
      await expect(home(page, "Latest thoughts")).toContainText("My renamed thought");
      await page.evaluate(() => { (window as unknown as { __seen: boolean }).__seen = false; });
      await tab(page, "Goals").click();
      await expect(page.getByRole("heading", { level: 1, name: "Goals" })).toBeFocused();
      await tab(page, "Home").click();
      await expect(home(page, "Latest thoughts")).toContainText("My renamed thought");
    })).toBe(false);
  });

  test("a check that fails keeps the text with a warning, and Retry checks again", async ({ page }, testInfo) => {
    await seeDayThenLeave(page);
    await page.route(`**/api/journal/${DAY}`, (route) => route.abort());
    await nextDay(page);
    const alert = page.getByRole("alert").filter({ hasText: "The text below was loaded earlier and may be out of date." });
    await expect(alert).toBeVisible();
    await expect(editor(page)).toHaveValue(FIRST);
    await expect(editor(page)).toBeDisabled();
    await expect(page.getByRole("status").filter({ hasText: "Not checked, may be out of date" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("day-not-checked.png") });
    await page.unroute(`**/api/journal/${DAY}`);
    await alert.getByRole("button", { name: "Retry journal" }).click();
    await onDay(page, DAY);
    await expect(page.getByText(/may be out of date/)).toHaveCount(0);
  });

  test("when the server answers with an error the old text goes", async ({ page }) => {
    await seeDayThenLeave(page);
    await page.route(`**/api/journal/${DAY}`, (route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "Something went wrong." } } }));
    await nextDay(page);
    await expect(page.getByRole("alert").filter({ hasText: "Something went wrong." })).toBeVisible();
    await expect(editor(page)).toHaveValue("");
    await expect(editor(page)).toBeDisabled();
  });

  test("when Home cannot be checked its old parts go, and the error with Retry takes their place", async ({ page }) => {
    await seeHomeThenLeave(page);
    await page.route("**/api/dashboard?**", (route) => route.abort());
    await tab(page, "Home").click();
    await expect(page.getByRole("alert").getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await expect(home(page, "Your year")).toHaveCount(0);
  });

  test("a lost session shows nothing old once the server says so, and ends at sign-in", async ({ page }) => {
    await seeDayThenLeave(page);
    await page.route("**/api/**", (route) => route.fulfill({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in." } } }));
    await nextDay(page);
    await expect(page).toHaveURL(/\/sign-in\?redirect_url=/);
    await expect(page.locator("body")).not.toContainText(FIRST);
    await page.goBack();
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(editor(page)).toHaveCount(0);
  });

  for (const [name, next] of [["a sign-out", null], ["another account signing in", "999999"]] as const) {
    test(`${name} in another tab stops kept text here at once`, async ({ page }) => {
      await seeDayThenLeave(page);
      await page.evaluate((id) => { if (id) localStorage.setItem("nowment:offline-user", id); else localStorage.removeItem("nowment:offline-user"); }, next);
      const release = await holdReads(page);
      const shown = await everShown(page, FIRST, async () => {
        await nextDay(page);
        await expect(page.getByRole("status").filter({ hasText: "Loading journal…" }).first()).toBeVisible();
        await page.waitForTimeout(300);
      });
      expect(shown).toBe(false);
      release();
    });
  }

  test("signing out, locking the journal and a reload leave nothing kept, and nothing is ever stored", async ({ page }) => {
    await seeDayThenLeave(page);
    const stored = () => page.evaluate(async () => {
      const databases = await Promise.all((await indexedDB.databases()).map(({ name }) => new Promise<string>((resolve) => {
        const open = indexedDB.open(name!);
        open.onsuccess = () => {
          const db = open.result;
          const names = [...db.objectStoreNames];
          if (!names.length) { db.close(); resolve(""); return; }
          const transaction = db.transaction(names);
          const all = names.map((store) => transaction.objectStore(store).getAll());
          transaction.oncomplete = () => { db.close(); resolve(JSON.stringify(all.map((one) => one.result))); };
        };
        open.onerror = () => resolve("");
      })));
      const cached = (await Promise.all((await caches.keys()).map(async (name) => {
        const cache = await caches.open(name);
        return Promise.all((await cache.keys()).map(async (key) => key.url + await (await cache.match(key))!.text()));
      }))).flat();
      return [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), ...databases, ...cached].join("\n");
    });
    expect(await stored()).not.toContain(FIRST);

    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => { const open = indexedDB.open("nowment-keys"); open.onsuccess = () => resolve(open.result); });
      await new Promise<void>((resolve) => { const change = db.transaction("keys", "readwrite"); change.objectStore("keys").clear(); change.oncomplete = () => resolve(); });
      db.close();
    });
    await page.goto(`/journal/${DAY}`);
    await expect(page.getByRole("heading", { name: /Unlock your journal/ })).toBeVisible();
    await expect(editor(page)).toHaveCount(0);

    await trustDevice(page);
    await seeDayThenLeave(page);
    await page.route("**/api/auth/sign-out", (route) => route.fulfill({ status: 204 }));
    await page.getByRole("button", { name: /^Account menu for / }).first().click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    expect(await stored()).not.toContain(FIRST);
    await page.goBack();
    await expect(page.getByRole("heading", { name: /Unlock your journal/ })).toBeVisible();
    await expect(editor(page)).toHaveCount(0);
  });

  test("after a restore the earlier text is not shown", async ({ page }) => {
    await seeDayThenLeave(page);
    await page.getByRole("link", { name: "Settings" }).first().click({ timeout: 2000 }).catch(async () => {
      await page.getByRole("button", { name: /^Account menu for / }).first().click();
      await page.getByRole("link", { name: "Settings" }).last().click();
    });
    await page.getByRole("link", { name: /backup/i }).or(page.getByRole("button", { name: /backup/i })).first().click();
    const plain = { ...backup, dailyEntries: [{ ...backup.dailyEntries[0], content: "Text from the backup file." }] };
    await page.getByLabel("Restore backup file").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(plain)) });
    await page.getByRole("button", { name: "Restore backup", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Restore backup", exact: true }).click();
    await expect(page.getByText(/^Restored /).first()).toBeVisible();
    const shown = await everShown(page, FIRST, async () => {
      while (await page.evaluate(() => location.pathname) === "/settings") await page.goBack();
      await onDay(page, OTHER_DAY);
      await page.goBack();
      await onDay(page, DAY);
      await expect(editor(page)).toHaveValue("Text from the backup file.");
    });
    expect(shown).toBe(false);
  });
});

test("a revisit on a dead connection still ends on the offline page", async ({ browser, baseURL, viewport, request }) => {
  await restoreBackup(request);
  const app = new URL(baseURL!);
  let dead = false;
  const server: Server = createServer((incoming, outgoing) => {
    if (dead) { incoming.socket.destroy(); return; }
    const forward = send({ host: app.hostname, port: app.port, path: incoming.url, method: incoming.method, headers: { ...incoming.headers, host: app.host } }, (answer) => {
      outgoing.writeHead(answer.statusCode!, answer.headers);
      answer.pipe(outgoing);
    });
    forward.on("error", () => outgoing.destroy());
    incoming.pipe(forward);
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const context = await browser.newContext({ baseURL: `http://localhost:${(server.address() as AddressInfo).port}`, storageState: process.env.NOWMENT_E2E_STORAGE_STATE, viewport });
  try {
    const page = await context.newPage();
    await trustDevice(page);
    await page.goto("/dashboard");
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
    await seeDayThenLeave(page);
    dead = true;
    await nextDay(page);
    await expect(page.getByRole("heading", { name: "Can't reach Nowment" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Today's entry" })).toBeEditable();
    await expect(page.locator("body")).not.toContainText(FIRST);
  } finally {
    await context.close();
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
  }
});
