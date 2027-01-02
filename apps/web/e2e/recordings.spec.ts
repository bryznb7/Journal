import { type Page } from "@playwright/test";
import { expect, restoreBackup, test, writeHeaders } from "./journal";

const DAY = "2026-09-02";
const strip = (page: Page) => page.getByRole("region", { name: "Photos and audio" });
const notSaved = (page: Page) => strip(page).getByRole("alert").filter({ hasText: "Recording not saved (" });
const again = (page: Page) => strip(page).getByRole("button", { name: "Try again" });
const play = (page: Page) => strip(page).getByRole("button", { name: /^Play recording/ });

async function stored(page: Page): Promise<{ id: string }[]> {
  const response = await page.request.get(`/api/media?date=${DAY}`);
  expect(response.ok()).toBeTruthy();
  return (await response.json()).items;
}

const warns = (page: Page) => page.evaluate(() => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});

async function record(page: Page) {
  await strip(page).getByRole("button", { name: "Add photo or audio" }).click();
  await strip(page).getByRole("button", { name: "Record audio" }).click();
  await expect(strip(page).getByText(/^Recording 0:0[1-9] of/)).toBeVisible();
  await strip(page).getByRole("button", { name: "Stop recording" }).click();
}

test.beforeEach(async ({ page }) => {
  await restoreBackup(page.request);
  for (const { id } of await stored(page)) expect((await page.request.delete(`/api/media/${id}`, { headers: writeHeaders() })).ok()).toBeTruthy();
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const out = context.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    } });
  });
  await page.goto(`/journal/${DAY}`);
  await expect(strip(page).getByRole("button", { name: "Add photo or audio" })).toBeEnabled();
});

test("a recording whose save fails is kept and can be saved again", async ({ page }) => {
  let posts = 0;
  await page.route("**/api/media?id=*", (route) => ++posts < 3 ? route.abort("connectionreset") : route.continue());
  await record(page);
  await expect(notSaved(page)).toBeVisible();
  expect(await stored(page)).toHaveLength(0);
  expect(await warns(page)).toBe(true);
  await again(page).click();
  await expect.poll(() => posts).toBe(2);
  await expect(notSaved(page)).toBeVisible();
  await again(page).click();
  await expect(play(page)).toBeVisible();
  await expect(notSaved(page)).toHaveCount(0);
  expect(await stored(page)).toHaveLength(1);
  expect(await warns(page)).toBe(false);
});

test("a lost answer does not store the recording twice", async ({ page }) => {
  let posts = 0;
  await page.route("**/api/media?id=*", async (route) => {
    if (++posts > 1) return route.continue();
    await route.fetch();
    return route.abort("connectionreset");
  });
  await record(page);
  await expect(notSaved(page)).toBeVisible();
  await again(page).click();
  await expect(play(page)).toHaveCount(1);
  await expect(notSaved(page)).toHaveCount(0);
  expect(await stored(page)).toHaveLength(1);
});

test("leaving the day during a slow save still saves it, and a failure after leaving is shown with a way back", async ({ page }) => {
  let fail = () => {};
  const held = new Promise<void>((resolve) => { fail = resolve; });
  let posts = 0;
  await page.route("**/api/media?id=*", async (route) => {
    if (++posts > 1) return route.continue();
    await held;
    return route.abort("connectionreset");
  });
  await record(page);
  await expect(strip(page).getByText("Saving recording…")).toBeVisible();
  await page.getByRole("link", { name: /^Previous day/ }).click();
  await expect(page).toHaveURL(/2026-09-01$/);
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).getByText("Saving recording…")).toHaveCount(0);
  expect(await warns(page)).toBe(true);
  fail();
  const note = page.getByRole("status").filter({ hasText: "Recordings not saved:" });
  await expect(note).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await note.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`${DAY}$`));
  await expect(notSaved(page)).toBeVisible();
  await expect(note).toHaveCount(0);
  await again(page).click();
  await expect(play(page)).toBeVisible();
  expect(await stored(page)).toHaveLength(1);
});

test("leaving and coming back while a recording is on its way shows it once it is saved", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/media?id=*", async (route) => { await held; return route.continue(); });
  await record(page);
  await page.getByRole("link", { name: /^Previous day/ }).click();
  await expect(page).toHaveURL(/2026-09-01$/);
  await page.getByRole("link", { name: /^Next day/ }).click();
  await expect(strip(page).getByText("Saving recording…")).toBeVisible();
  release();
  await expect(play(page)).toHaveCount(1);
  await expect(strip(page).getByText("Saving recording…")).toHaveCount(0);
});

test("a recording that cannot be saved can be downloaded, or discarded after a question", async ({ page }) => {
  await page.route("**/api/media?id=*", (route) => route.abort("connectionreset"));
  await record(page);
  const downloading = page.waitForEvent("download");
  await strip(page).getByRole("button", { name: "Download" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`recording-${DAY}.webm`);
  await download.delete();
  await strip(page).getByRole("button", { name: "Discard" }).click();
  const question = page.getByRole("dialog", { name: "Discard this recording?" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(notSaved(page)).toBeVisible();
  await strip(page).getByRole("button", { name: "Discard" }).click();
  await question.getByRole("button", { name: "Discard recording" }).click();
  await expect(notSaved(page)).toHaveCount(0);
  await expect(strip(page).getByRole("button", { name: "Add photo or audio" })).toBeFocused();
  expect(await warns(page)).toBe(false);
});

test("closing the page with an unsaved recording asks first", async ({ page }) => {
  await page.route("**/api/media?id=*", (route) => route.abort("connectionreset"));
  await record(page);
  await expect(notSaved(page)).toBeVisible();
  const asked = page.waitForEvent("dialog");
  const leaving = page.reload({ timeout: 3000 }).catch(() => null);
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await leaving;
  await expect(notSaved(page)).toBeVisible();
});
