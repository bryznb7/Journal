import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { test, trustDevice, writeHeaders } from "./journal";

const picture = async (page: Page, colour: string) => Buffer.from(await page.evaluate((fill) => {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  const context = canvas.getContext("2d")!;
  context.fillStyle = fill;
  context.fillRect(0, 0, 640, 480);
  return canvas.toDataURL("image/png").split(",")[1];
}, colour), "base64");

const strip = (page: Page) => page.getByRole("region", { name: "Photos and audio" });

async function addPhoto(page: Page, caption: string, colour: string) {
  await strip(page).locator("input[accept='image/*']").setInputFiles({ name: "picture.png", mimeType: "image/png", buffer: await picture(page, colour) });
  await strip(page).getByLabel("Caption (optional)").fill(caption);
  await strip(page).getByRole("button", { name: "Add photo", exact: true }).click();
}

const storedPhotos = async (request: APIRequestContext): Promise<{ id: string }[]> => {
  const response = await request.get("/api/media?date=2026-09-02", { headers: writeHeaders() });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).items;
};

const warns = (page: Page) => page.evaluate(() => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});

test("an added photo shows at once as not saved, keeps to its day, survives a lost answer and is stored once", async ({ page, request }) => {
  for (const { id } of await storedPhotos(request)) expect((await request.delete(`/api/media/${id}`, { headers: writeHeaders() })).ok()).toBeTruthy();
  await trustDevice(page);
  await page.goto("/journal/2026-09-02");
  const opener = (caption: string) => strip(page).getByRole("button", { name: `Open ${caption}`, exact: true });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let posts = 0;
  await page.route("**/api/media?id=*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    if (posts !== 1) return route.continue();
    await held;
    await route.fetch();
    return route.abort("connectionreset");
  });

  await addPhoto(page, "Synthetic harbour", "teal");
  await expect(strip(page).getByRole("img", { name: "Synthetic harbour" })).toBeVisible();
  await expect(strip(page).getByText("Not saved yet", { exact: true })).toBeVisible();
  await expect(strip(page).getByRole("button", { name: "Add photo or audio" })).toBeFocused();
  await addPhoto(page, "Synthetic beach", "orange");
  await expect(strip(page).getByText("Saving 2 photos. They are not saved yet.")).toBeVisible();
  expect(await warns(page)).toBe(true);
  await expect.poll(() => posts).toBe(1);

  await page.getByRole("link", { name: "Thoughts" }).first().click();
  await expect(page).toHaveURL(/\/thoughts$/);
  release();
  const notice = page.getByRole("status").filter({ hasText: "Photos not saved:" });
  await expect(notice).toBeVisible();
  await notice.getByRole("link").click();
  await expect(page).toHaveURL(/\/journal\/2026-09-02$/);
  await expect(opener("Synthetic harbour")).toHaveCount(1);
  await expect(opener("Synthetic beach")).toHaveCount(1);
  await expect(strip(page).getByText(/[Nn]ot saved/)).toHaveCount(0);
  expect(await warns(page)).toBe(false);

  posts = 0;
  await page.unroute("**/api/media?id=*");
  await page.route("**/api/media?id=*", async (route) => {
    if (route.request().method() !== "POST" || posts++ > 0) return route.continue();
    await route.fetch();
    return route.abort("connectionreset");
  });
  await addPhoto(page, "Synthetic field", "olive");
  await expect(strip(page).getByRole("alert")).toHaveText("Not saved. Can't reach Nowment.");
  await page.screenshot({ path: test.info().outputPath("after.png") });
  await expect(opener("Synthetic field")).toHaveCount(0);
  await strip(page).getByRole("button", { name: "Try again saving Synthetic field" }).click();
  await expect(opener("Synthetic field")).toHaveCount(1);
  expect(posts).toBe(2);
  expect(await storedPhotos(request)).toHaveLength(3);
  await page.reload();
  for (const caption of ["Synthetic harbour", "Synthetic beach", "Synthetic field"]) await expect(opener(caption)).toHaveCount(1);
  for (const caption of ["Synthetic harbour", "Synthetic beach", "Synthetic field"]) {
    await strip(page).getByRole("button", { name: `Delete ${caption}`, exact: true }).click();
    await expect(opener(caption)).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Thoughts" }).first().click();
  await expect.poll(async () => (await storedPhotos(request)).length).toBe(0);
});
