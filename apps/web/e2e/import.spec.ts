import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import backup from "./fixtures/daybook-backup.json";
import { zipBytes } from "../test/zip-fixture";

const JOURNAL_PROMPT = "What’s on your mind today?";
const IMPORTED = "Imported text for the second of September.";
const phoneWidth = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const fits = async (page: Page, at: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${at} horizontal overflow`).toBe(true);
const markdown = (name: string, text: string) => ({ name, mimeType: "text/markdown", buffer: Buffer.from(text) });
const notes = [
  markdown("2026-08-30.md", "Synthetic imported day one."),
  markdown("2026-08-31.md", "---\ndate: 2026-08-31\n---\nSynthetic imported day two."),
  markdown("2026-09-02.md", IMPORTED)
];
const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "Please confirm" });
const pane = (page: Page) => page.getByRole("region", { name: "Import" });

async function choose(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose files" }).click();
  await (await chooser).setFiles(files);
}

async function openImport(page: Page) {
  await page.goto("/settings#import");
  await expect(page.getByRole("heading", { name: "Import", exact: true })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  const response = await page.request.post("/api/restore", {
    headers: { origin: process.env.DAYBOOK_E2E_BASE_URL! },
    data: backup
  });
  expect(response.ok(), `Synthetic restore failed with HTTP ${response.status()}`).toBeTruthy();
});

test("an import previews, skips written days, replaces into version history and does nothing the second time", async ({ page }) => {
  await openImport(page);
  await choose(page, notes);
  await expect(page.getByText("Markdown or text: 3 files", { exact: true })).toBeVisible();
  await expect(page.getByText("Found 3 days to import.")).toBeVisible();
  await expect(page.getByText("2 new days to add.")).toBeVisible();
  await expect(page.getByText("1 day you have already written has different text.")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Skip them" })).toBeChecked();
  await page.locator("summary", { hasText: "Days you have already written (1)" }).click();
  await expect(pane(page).getByText(/^2 Sep( 2026)?: yours 4 words, imported 7 words$/)).toBeVisible();

  await page.getByRole("button", { name: "Import 2 days" }).click();
  await expect(confirmDialog(page)).toContainText("Import 2 new days? 1 day you have already written stays as it is.");
  await confirmDialog(page).getByRole("button", { name: "Import", exact: true }).click();
  const skipped = "Imported 2 new days. 1 day you had already written was left as written.";
  await expect(pane(page).getByText(skipped)).toBeFocused();
  await expect(page.locator("#status")).toHaveText(skipped);
  expect((await (await page.request.get("/api/journal/2026-09-02")).json()).content).toBe("Synthetic journal search marker.");
  expect((await (await page.request.get("/api/journal/2026-08-31")).json()).content).toBe("Synthetic imported day two.");

  await page.getByRole("button", { name: "Import more" }).click();
  await choose(page, notes);
  await expect(page.getByText("2 days are already the same in Dearo.")).toBeVisible();
  await page.getByRole("radio", { name: "Replace" }).check();
  await page.getByRole("button", { name: "Import 1 day" }).click();
  await expect(confirmDialog(page)).toContainText("Replace 1 day you have already written? The text you replace stays in each day's version history.");
  await confirmDialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(pane(page).getByText("Replaced 1 day. 2 days were already in Dearo.")).toBeFocused();

  await page.goto("/journal/2026-09-02");
  await expect(page.getByRole("textbox", { name: JOURNAL_PROMPT })).toHaveValue(IMPORTED);
  if (phoneWidth(page)) await page.getByRole("button", { name: "History", exact: true }).click();
  else {
    await page.locator("summary", { hasText: "Version history" }).click();
    await page.getByRole("button", { name: /^Preview the version from / }).first().click();
  }
  await expect(page.getByRole("dialog", { name: "Version history" })).toContainText("Synthetic journal search marker.");

  await openImport(page);
  await choose(page, notes);
  await expect(page.getByText("Nothing new to import.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Import \d+ days?$/ })).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
});

test("a Day One zip shows its source and what was left out, and the pane fits the screen", async ({ page }) => {
  const journal = readFileSync(join(test.info().project.testDir, "../test/fixtures/import/day-one-journal.json"));
  const zip = zipBytes([
    { name: "Journal.json", data: new Uint8Array(journal) },
    { name: "photos/0cc175b9c0f1b6a831c399e269772661.jpeg", data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) },
    { name: "__MACOSX/._Journal.json", data: "resource fork" }
  ]);
  await openImport(page);
  await choose(page, [{ name: "Day One export.zip", mimeType: "application/zip", buffer: Buffer.from(zip) }]);
  await expect(page.getByText("Day One: 1 file, 6 entries", { exact: true })).toBeVisible();
  await expect(page.getByText("Found 3 days to import.")).toBeVisible();
  await page.locator("summary", { hasText: "What was left out" }).click();
  await expect(page.getByText("Photos and other media in 2 entries were left out; only the text is imported.")).toBeVisible();
  await expect(page.getByText("Tags Dearo cannot keep: Work Life, 2024.")).toBeVisible();
  await expect(page.getByText("Day One export.zip/Journal.json: Entry 5: no valid date.")).toBeVisible();
  await fits(page, "import preview");
  await expect(page.getByRole("button", { name: "Import 3 days" })).toBeVisible();
});

test("a refused import says why and continues from the part that failed", async ({ page }) => {
  const message = JSON.parse(readFileSync(join(test.info().project.testDir, "../../api/internal/postgres/testdata/storage-cap.json"), "utf8")).storageFullMessage as string;
  let refuse = true;
  await page.route("**/api/import", async (route) => {
    const body = route.request().postDataJSON() as { dryRun: boolean };
    if (!body.dryRun && refuse) await route.fulfill({ status: 413, json: { error: { code: "storage_full", message } } });
    else await route.continue();
  });
  await openImport(page);
  await choose(page, notes.slice(0, 2));
  await page.getByRole("button", { name: "Import 2 days" }).click();
  await confirmDialog(page).getByRole("button", { name: "Import", exact: true }).click();
  const alert = page.getByRole("alert").filter({ hasText: message });
  await expect(alert).toContainText(`Nothing was imported. ${message}`);
  await expect(alert).toBeFocused();
  expect((await (await page.request.get("/api/journal/2026-08-30")).json()).content).toBe("");
  refuse = false;
  await alert.getByRole("button", { name: "Continue import" }).click();
  await expect(pane(page).getByText("Imported 2 new days.")).toBeFocused();
  expect((await (await page.request.get("/api/journal/2026-08-30")).json()).content).toBe("Synthetic imported day one.");
  await fits(page, "import result");
});
