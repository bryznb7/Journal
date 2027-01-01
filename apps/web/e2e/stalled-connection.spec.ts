import { createServer, request as send, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, readDay, restoreBackup, saveDay, test, trustDevice } from "./journal";

const DAY = "2026-11-05";
const WRITTEN = "Synthetic words from a stalled train";
const SAVED = "Synthetic words saved before";

let server: Server;
let context: BrowserContext;
let page: Page;
let stalled = false;
let documents: (() => void)[] = [];

const box = () => page.getByRole("textbox", { name: "Today's entry" });
const save = () => page.getByRole("button", { name: "Save to my journal" });
const savedStatus = () => page.getByRole("status").filter({ hasText: /^\s*Saved\s*$/ }).first();

test.beforeEach(async ({ browser, baseURL, request, viewport }) => {
  await restoreBackup(request);
  stalled = false;
  documents = [];
  const app = new URL(baseURL!);
  server = createServer((incoming, outgoing: ServerResponse) => {
    const headers = { ...incoming.headers, host: app.host };
    if (headers.origin) headers.origin = app.origin;
    const pass = () => {
      const forward = send({ host: app.hostname, port: app.port, path: incoming.url, method: incoming.method, headers }, (answer) => {
        outgoing.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(outgoing);
      });
      forward.on("error", () => outgoing.destroy());
      incoming.pipe(forward);
    };
    if (!stalled) pass();
    else if (incoming.headers.accept?.includes("text/html")) documents.push(pass);
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  context = await browser.newContext({ baseURL: `http://localhost:${(server.address() as AddressInfo).port}`, storageState: process.env.NOWMENT_E2E_STORAGE_STATE, viewport });
  await context.clock.setFixedTime(new Date(`${DAY}T10:00:00`));
  page = await context.newPage();
  await trustDevice(page);
  await page.goto("/dashboard");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
  await page.goto("about:blank");
});

test.afterEach(async () => {
  await context.close();
  server.closeAllConnections();
  await new Promise((resolve) => { server.close(resolve); });
});

test("a stalled connection gives a page to write on, and the text reaches a blank day once the connection is back", async ({ request }) => {
  stalled = true;
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Can't reach Nowment" })).toBeVisible();
  await expect(save()).toBeHidden();
  await box().fill(WRITTEN);
  await page.screenshot({ path: test.info().outputPath("after.png"), fullPage: true });
  await save().click();
  await page.waitForURL(`/journal/${DAY}`);
  await expect(box(), "a second stall keeps the text").toHaveValue(WRITTEN);
  expect(documents).toHaveLength(2);
  stalled = false;
  await save().click();
  await expect(savedStatus()).toBeVisible();
  expect(await readDay(request, DAY)).toBe(WRITTEN);
});

test("text written during a stall is added below a day that already has text only when the writer chooses", async ({ request }) => {
  expect((await saveDay(request, DAY, SAVED)).ok()).toBe(true);
  stalled = true;
  await page.goto("/dashboard");
  await box().fill(WRITTEN);
  stalled = false;
  await save().click();
  const add = page.getByRole("button", { name: "Add this device's text below" });
  await expect(add).toBeVisible();
  expect(await readDay(request, DAY)).toBe(SAVED);
  await add.click();
  await expect(savedStatus()).toBeVisible();
  expect(await readDay(request, DAY)).toBe(`${SAVED}\n\n${WRITTEN}`);
});

test("an answer that comes after the limit opens the app without a second request", async () => {
  stalled = true;
  await page.goto("/dashboard");
  await expect(box()).toBeVisible();
  stalled = false;
  expect(documents).toHaveLength(1);
  const asked: string[] = [];
  server.prependListener("request", (incoming) => { if (incoming.headers.accept?.includes("text/html")) asked.push(incoming.url!); });
  documents[0]();
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  expect(asked).toEqual([]);
});
