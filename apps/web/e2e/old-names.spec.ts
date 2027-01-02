import type { Page } from "@playwright/test";
import { test } from "./browser";
import { authSecret, expect, openOfflinePage, storeJournalKey, userId } from "./journal";
import { localDateString } from "../lib/dates";

const DAY = "2025-03-14";
const DRAFT = "Synthetic draft from before the rename";

const seed = (page: Page, entries: Record<string, string>) => page.evaluate((all) => { for (const [key, value] of Object.entries(all)) localStorage.setItem(key, value); }, entries);

const held = (page: Page) => page.evaluate(async () => {
  const databases = (await indexedDB.databases()).map(({ name }) => name).filter((name) => name?.endsWith("-keys")).sort();
  const keys: string[] = [];
  const extractable: boolean[] = [];
  for (const name of databases) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name!);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const store = db.transaction("keys", "readonly").objectStore("keys");
    await new Promise<void>((resolve) => { const all = store.getAllKeys(); all.onsuccess = () => { keys.push(...all.result.map((key) => `${name} ${key}`)); resolve(); }; });
    await new Promise<void>((resolve) => { const all = store.getAll(); all.onsuccess = () => { extractable.push(...all.result.filter((value) => value instanceof CryptoKey).map((value) => value.extractable)); resolve(); }; });
    db.close();
  }
  return { storage: Object.keys(localStorage).sort(), databases, keys, extractable };
});

test("a browser from before the rename stays signed in and unlocked, keeps its draft and theme, and signs out of everything", { tag: "@once" }, async ({ browser, baseURL }, testInfo) => {
  const email = process.env.NOWMENT_E2E_EMAIL;
  const password = process.env.NOWMENT_E2E_PASSWORD;
  test.skip(!email || !password, "needs the throwaway account's credentials");
  const id = userId();
  const context = await browser.newContext({ baseURL, viewport: testInfo.project.use.viewport, colorScheme: "light", storageState: { cookies: [], origins: [] } });
  try {
    const signedIn = await context.request.post("/api/auth/sign-in", { headers: { origin: new URL(baseURL!).origin }, data: { email, password: await authSecret(email!, password!) } });
    expect(signedIn.ok(), `Sign-in failed with HTTP ${signedIn.status()}`).toBeTruthy();
    const [session] = await context.cookies();
    const useOldCookie = async () => {
      await context.clearCookies();
      await context.addCookies([{ ...session, name: "daybook_session" }]);
    };
    await useOldCookie();

    const page = await context.newPage();
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (!document.body) return;
        document.documentElement.dataset.themeAtBody = document.documentElement.dataset.theme;
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await openOfflinePage(page);
    await storeJournalKey(page, "daybook-keys");
    await seed(page, {
      [`daybook:${id}:journal:${DAY}`]: DRAFT, "daybook:theme": JSON.stringify({ appearanceMode: "dark" }), "daybook:text-size": "large", "daybook:sidebar-collapsed": "1"
    });
    await page.evaluate(() => caches.open("daybook-static-v13"));

    await page.route("**/api/settings", (route) => route.request().method() === "GET" ? new Promise<void>((resolve) => setTimeout(resolve, 1500)).then(() => route.continue()) : route.continue());
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator("html")).toHaveAttribute("data-theme-at-body", "dark");
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
    await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("after.png") });

    const cookies = await context.cookies();
    expect(cookies.map(({ name }) => name)).toEqual(["nowment_session"]);
    expect(cookies[0].value === session.value, "the session is the same one").toBe(true);
    expect({ httpOnly: cookies[0].httpOnly, sameSite: cookies[0].sameSite, path: cookies[0].path }).toEqual({ httpOnly: true, sameSite: "Lax", path: "/" });
    expect(Math.abs(cookies[0].expires - session.expires)).toBeLessThan(5);
    const moved = await held(page);
    expect(moved.storage.filter((key) => key.startsWith("daybook"))).toEqual([]);
    expect(moved.storage).toContain(`nowment:${id}:journal:${DAY}`);
    expect(moved.databases).toEqual(["nowment-keys"]);
    expect(moved.keys).toContain(`nowment-keys ${id}`);
    expect(moved.extractable).toEqual([false]);
    await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(["nowment-static-v14"]);

    await page.route("**/api/journal/*", (route) => route.request().method() === "PUT" ? route.abort() : route.fallback());
    await page.goto(`/journal/${DAY}`);
    await expect(page.locator("#journal-content")).toHaveValue(DRAFT);

    await storeJournalKey(page, "daybook-keys");
    await seed(page, { [`daybook:${id}:journal:${DAY}`]: "Synthetic text from a tab left open", "daybook:offline-user": String(id) });
    await useOldCookie();
    await page.getByRole("button", { name: /^Account menu for / }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("dialog", { name: "Sign out and lose unsaved writing?" }).getByRole("button", { name: "Sign out and delete unsaved writing" }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    const left = await held(page);
    expect(left.storage.filter((key) => key.includes(`:${id}:journal:`) || key.includes(`:${id}:thought:`) || key.endsWith("offline-user"))).toEqual([]);
    expect(left.keys).toEqual([]);
    expect(await context.cookies()).toEqual([]);
  } finally {
    await context.close();
  }
});

test("the offline page finds today's draft and the theme under their old names, and clears them after a sign-out in an old tab", { tag: "@once" }, async ({ page }) => {
  await openOfflinePage(page);
  const id = String(userId());
  const key = `daybook:${id}:journal:${localDateString()}`;
  await seed(page, { "daybook:offline-user": id, [key]: DRAFT, "daybook:theme": JSON.stringify({ appearanceMode: "dark" }) });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("textbox", { name: "Today's entry" })).toHaveValue(DRAFT);
  expect((await held(page)).storage).toEqual(["daybook:offline-user", key.replace("daybook", "nowment"), "nowment:offline-user", "nowment:old-tab-user", "nowment:theme"].sort());

  await storeJournalKey(page, "nowment-keys");
  await page.evaluate(() => localStorage.removeItem("daybook:offline-user"));
  await page.reload();
  await expect.poll(async () => { const { storage, keys } = await held(page); return { storage, keys }; }).toEqual({ storage: ["nowment:theme"], keys: [] });
  await expect(page.getByRole("textbox", { name: "Today's entry" })).toHaveCount(0);
});
