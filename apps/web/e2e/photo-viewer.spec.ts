import type { Page } from "@playwright/test";
import { expect, test, trustDevice, writeHeaders } from "./journal";

const DATE = "2026-03-14";

const drawPhoto = (page: Page, width: number, height: number) => page.evaluate(async ([w, h]) => {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d")!;
  const shade = context.createLinearGradient(0, 0, w, h);
  shade.addColorStop(0, "#1d6fa5");
  shade.addColorStop(1, "#f2c14e");
  context.fillStyle = shade;
  context.fillRect(0, 0, w, h);
  return canvas.toDataURL("image/jpeg").split(",")[1];
}, [width, height]);

const shownWidth = (page: Page) => page.getByRole("dialog").getByRole("img").evaluate((image: HTMLImageElement) => image.complete ? image.naturalWidth : 0);

for (const [shape, width, height] of [["wide", 1600, 1200], ["tall", 900, 1600]] as const) {
  test(`a ${shape} photo opens at once, survives a lost connection and sharpens in place`, async ({ page }) => {
    await trustDevice(page);
    await page.goto(`/journal/${DATE}`);
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from(await drawPhoto(page, width, height), "base64") });
    await page.getByLabel("Caption (optional)").fill(`A ${shape} sky`);
    const upload = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/api/media?"));
    await page.getByRole("button", { name: "Add photo", exact: true }).click();
    const { id } = await (await upload).json() as { id: string };
    try {
      const full = `**/api/media/${id}`;
      let release = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      await page.route(full, (route) => route.abort("connectionreset"));
      const opener = page.getByRole("button", { name: `Open A ${shape} sky`, exact: true });
      await opener.click();
      const dialog = page.getByRole("dialog", { name: `A ${shape} sky` });
      await expect(dialog.getByRole("alert")).toHaveText("Nowment couldn't load the full photo. Check your connection, then try again.");
      await expect.poll(() => shownWidth(page)).toBe(Math.round(320 * width / Math.max(width, height)));

      await page.unroute(full);
      await page.route(full, async (route) => { await held; await route.continue(); });
      await dialog.getByRole("button", { name: "Try again" }).click();
      await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
      await expect(dialog).toHaveAccessibleDescription("Loading the full photo…");
      const before = await dialog.getByRole("img").boundingBox();
      const frame = await dialog.boundingBox();
      release();
      await expect.poll(() => shownWidth(page)).toBe(width);
      await expect(dialog.getByRole("status")).toHaveText("");
      expect(await dialog.getByRole("img").boundingBox()).toEqual(before);
      expect(await dialog.boundingBox()).toEqual(frame);
      expect(before!.width / before!.height).toBeCloseTo(width / height, 1);
      await page.screenshot({ path: test.info().outputPath("after.png") });

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(await opener.locator("img").evaluate(async (image: HTMLImageElement) => { const copy = new Image(); copy.src = image.src; await copy.decode(); return copy.naturalWidth; })).toBeGreaterThan(0);
    } finally {
      await page.request.delete(`/api/media/${id}`, { headers: writeHeaders() });
    }
  });
}
