import { createServer, request as send, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page, Request, Route } from "@playwright/test";
import { expect, readDay, restoreBackup, test, trustDevice } from "./journal";

const payload = (request: Request) => request.method() === "GET" && new URL(request.url()).searchParams.has("_rsc");
const tabs = (page: Page) => page.getByRole("navigation", { name: "Primary navigation" });
const tab = (page: Page, name: string) => tabs(page).getByRole("link", { name: new RegExp(`^${name}`) });
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });

async function openAhead(page: Page, path: string) {
  await page.goto(path);
  await expect(tab(page, "Journal")).toHaveAttribute("href", /^\/journal\/\d{4}-\d{2}-\d{2}$/);
  await page.waitForLoadState("networkidle");
}

test.describe("pages fetched ahead", () => {
  test.use({ serviceWorkers: "block" });
  test.beforeEach(async ({ request }) => restoreBackup(request));

  test("the tabs and the previous day open while the server has not answered", async ({ page }, testInfo) => {
    await openAhead(page, "/journal/2026-09-02");
    const asked: string[] = [];
    await page.route((url) => url.searchParams.has("_rsc") || url.pathname.startsWith("/api/"), (route) => { asked.push(route.request().url()); });
    await page.getByRole("link", { name: /^Previous day/ }).click();
    await expect(heading(page, /Tuesday 1 September/)).toBeFocused();
    for (const [name, title] of [["Memories", "Memories"], ["Thoughts", "Thoughts"], ["Goals", "Goals"], ["Home", "Home"]]) {
      await tab(page, name).click();
      await expect(heading(page, title)).toBeFocused();
      await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
    }
    await tab(page, "Journal").click();
    await expect(heading(page, /^Today, /)).toBeFocused();
    expect(asked.length).toBeGreaterThan(0);
    await page.screenshot({ path: testInfo.outputPath("after.png") });
  });

  test("the first load goes first, and what is fetched ahead is the same for everyone", async ({ page, browser, baseURL }) => {
    const order: string[] = [];
    const bodies: Promise<{ url: string; full: boolean; headers: Record<string, string>; cache: string; body: string }>[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/api/")) order.push("read");
      if (payload(request) && !request.headers()["next-router-prefetch"]) order.push("ahead");
    });
    page.on("response", (response) => {
      if (!payload(response.request()) || !response.ok()) return;
      const headers = response.request().headers();
      bodies.push(response.text().then((body) => ({ url: response.url(), full: !headers["next-router-prefetch"], headers, cache: response.headers()["cache-control"] ?? "", body })));
    });
    await openAhead(page, "/dashboard");
    expect(order.indexOf("ahead")).toBeGreaterThan(order.lastIndexOf("read"));
    const seen = await Promise.all(bodies);
    expect(seen.filter((one) => one.full).map((one) => new URL(one.url).pathname)).toEqual(expect.arrayContaining(["/thoughts", "/memories", "/wishlist"]));
    const account = await page.evaluate(() => fetch("/api/auth/me").then((response) => response.json())) as { email: string; name: string };
    const stranger = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const plain = (body: string) => body.replace(/"nonce":"[^"]*"/g, "").replace(/"[\w-]{21}[vm]"/g, "").replace(/[^ -~]+/g, "");
    for (const one of seen) {
      for (const secret of [account.email, account.name]) expect(one.body).not.toContain(secret);
      expect(one.cache, one.url).toContain("no-store");
      const headers = Object.fromEntries(Object.entries(one.headers).filter(([name]) => name.startsWith("next-") || name === "rsc"));
      expect(plain(await (await stranger.request.get(one.url, { headers })).text()), one.url).toBe(plain(one.body));
    }
    await stranger.close();
  });

  test("with data saver on nothing is fetched ahead, and the tabs still open", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: true, effectiveType: "4g" }) }));
    const ahead: string[] = [];
    page.on("request", (request) => { if (payload(request) && !request.headers()["next-router-prefetch"]) ahead.push(request.url()); });
    await page.goto("/dashboard");
    await expect(page.locator("#journal-content")).toBeEnabled();
    await page.waitForTimeout(2500);
    expect(ahead).toEqual([]);
    await tab(page, "Journal").click();
    await expect(heading(page, /^Today, /)).toBeFocused();
  });

  test("text typed just before a tap has as long to be sent as the server takes to answer", async ({ page, request }) => {
    await openAhead(page, "/journal/2026-08-30");
    await expect(page.locator("#journal-content")).toBeEnabled();
    let asked = 0;
    await page.route("**/wishlist", async (route) => {
      if (route.request().method() !== "HEAD") return route.fallback();
      asked++;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.locator("#journal-content").fill("Synthetic last words");
    await tab(page, "Goals").click();
    await expect.poll(() => asked).toBe(1);
    await expect(page.locator("#journal-content")).toHaveValue("Synthetic last words");
    await expect(heading(page, "Goals")).toBeFocused();
    expect(await readDay(request, "2026-08-30")).toBe("Synthetic last words");
  });

  test("the Journal tab opens the new day in a tab that was open all night, also when its timers slept", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-09-02T23:59:00"));
    await openAhead(page, "/memories");
    await expect(tab(page, "Journal")).toHaveAttribute("href", "/journal/2026-09-02");
    await page.clock.setFixedTime(new Date("2026-09-03T07:00:00"));
    await tab(page, "Journal").click();
    await expect(page).toHaveURL(/\/journal\/2026-09-03$/);
    await expect(heading(page, /^Today, Thursday 3 September/)).toBeFocused();
  });

  test("a page fetched ahead still opens at once after most of an hour of writing, and is fetched again after that", async ({ page }) => {
    await openAhead(page, "/dashboard");
    const asked: string[] = [];
    await page.route((url) => url.searchParams.has("_rsc"), (route) => { asked.push(new URL(route.request().url()).pathname); });
    await page.clock.setFixedTime(Date.now() + 50 * 60_000);
    await tab(page, "Memories").click();
    await expect(heading(page, "Memories")).toBeFocused();
    await page.clock.setFixedTime(Date.now() + 120 * 60_000);
    asked.length = 0;
    await tab(page, "Goals").click();
    await expect.poll(() => asked).toContain("/wishlist");
    await expect(heading(page, "Memories")).toBeVisible();
  });

  test("signing out leaves with a full page load that drops what was fetched ahead", async ({ page }) => {
    await openAhead(page, "/dashboard");
    await page.route("**/api/auth/sign-out", (route) => route.fulfill({ status: 204 }));
    await page.evaluate(() => { (window as unknown as { kept?: boolean }).kept = true; });
    await page.getByRole("button", { name: /^Account menu for / }).first().click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    expect(await page.evaluate(() => "kept" in window)).toBe(false);
    expect(await page.evaluate(async () => {
      const urls = (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((request) => request.url)))).flat();
      return urls.filter((url) => url.includes("_rsc"));
    })).toEqual([]);
  });

  test("a page file that failed while it was fetched ahead costs a full page load, not an error page", async ({ page }) => {
    let failing = false;
    const failed: string[] = [];
    page.on("request", (request) => { if (payload(request) && !request.headers()["next-router-prefetch"]) failing = true; });
    await page.route(/\/_next\/static\/chunks\/.*\.js$/, (route) => {
      if (!failing) return route.continue();
      failed.push(route.request().url());
      return route.fulfill({ status: 404, body: "" });
    });
    await openAhead(page, "/memories");
    expect(failed.length).toBeGreaterThan(0);
    await page.unroute(/\/_next\/static\/chunks\/.*\.js$/);
    await page.evaluate(() => { (window as unknown as { kept?: boolean }).kept = true; });
    await tab(page, "Journal").click();
    await expect(heading(page, /^Today, /)).toBeVisible();
    await expect(page.locator("#journal-content")).toBeEnabled();
    expect(await page.evaluate(() => "kept" in window)).toBe(false);
  });

  test("when the code that fetches pages ahead does not load, the tabs open as they did without it", async ({ page }) => {
    await page.goto("/memories");
    await page.route(/\/_next\/static\/chunks\/.*\.js$/, (route) => route.abort());
    await page.waitForTimeout(3000);
    await page.unroute(/\/_next\/static\/chunks\/.*\.js$/);
    await expect(tab(page, "Journal")).toHaveAttribute("href", "/journal");
    for (const name of ["Goals", "Thoughts"]) {
      await tab(page, name).click();
      await expect(heading(page, name)).toBeFocused();
    }
  });

  test("an old page that the server no longer accepts asks for a reload", async ({ page }) => {
    await openAhead(page, "/dashboard");
    await page.route("**/api/**", (route) => route.fulfill({ status: 426, json: { error: { code: "client_outdated", message: "Nowment has been updated. Reload to continue." } } }));
    await tab(page, "Goals").click();
    await expect(heading(page, "Goals")).toBeFocused();
    await expect(page.getByRole("button", { name: "Reload", exact: true })).toBeVisible();
  });

  test("after a quiet while a tap keeps the writing on screen until the server answers", async ({ page }) => {
    await openAhead(page, "/journal/2026-08-30");
    await expect(page.locator("#journal-content")).toBeEnabled();
    await page.route("**/icon-192.png", () => {});
    const held: Route[] = [];
    await page.route("**/wishlist", (route) => { held.push(route); });
    await page.clock.setFixedTime(Date.now() + 60_000);
    await tab(page, "Goals").click();
    await expect.poll(() => held.length).toBe(1);
    await page.locator("#journal-content").fill("Synthetic text on a stalled line");
    await held[0].continue();
    await expect(heading(page, "Goals")).toBeFocused();
  });

  test("a lost session ends at sign-in from a page fetched ahead", async ({ page }) => {
    await openAhead(page, "/dashboard");
    await page.route("**/api/**", (route) => route.fulfill({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in." } } }));
    await tab(page, "Goals").click();
    await expect(page).toHaveURL(/\/sign-in\?redirect_url=/);
    await expect(tabs(page)).toHaveCount(0);
  });
});

test("a tap on a dead connection still ends on the offline page where today can be written", async ({ browser, baseURL, viewport }) => {
  const app = new URL(baseURL!);
  let dead = false;
  let silent = false;
  const server: Server = createServer((incoming, outgoing) => {
    if (silent) return;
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
    for (const [cut, mend] of [
      [async () => { dead = true; }, async () => { dead = false; }],
      [() => context.setOffline(true), () => context.setOffline(false)],
      [async () => { silent = true; }, async () => { silent = false; server.closeAllConnections(); }]
    ]) {
      await openAhead(page, "/memories");
      await cut();
      await tab(page, "Journal").click();
      await expect(page.getByRole("heading", { name: "Can't reach Nowment" })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("textbox", { name: "Today's entry" })).toBeEditable();
      await mend();
    }
  } finally {
    await context.close();
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
  }
});
