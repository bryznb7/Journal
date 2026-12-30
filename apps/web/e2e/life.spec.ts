import type { Page } from "@playwright/test";
import backup from "./fixtures/nowment-backup.json";
import { lifeRowLabel, lifeSummary, lifeWeeks, type LifeWeeks } from "../lib/life-weeks";
import { expect, restoreBackup, test, writeHeaders } from "./journal";
import { pathDay } from "./today";

const phoneWidth = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const fits = async (page: Page, at: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${at} horizontal overflow`).toBe(true);
const h1 = (page: Page) => page.getByRole("heading", { level: 1, name: "Life in weeks", exact: true });

const reviewLinks = async (page: Page) => {
  if (!phoneWidth(page)) return page.getByRole("complementary", { name: "Sidebar" }).getByRole("navigation", { name: "Reviews" });
  await page.getByRole("button", { name: /^Account menu for / }).click();
  return page.getByRole("region", { name: "Account", exact: true }).getByRole("navigation", { name: "Reviews" });
};

test.beforeEach(async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await restoreBackup(page.request);
});

test("Life in weeks without a birth date explains the view and leads to Settings and back", async ({ page }) => {
  const { appearanceMode, accentColor } = backup.settings;
  const cleared = await page.request.put("/api/settings", { headers: writeHeaders(), data: { appearanceMode, accentColor, birthDate: null } });
  expect(cleared.ok(), `Clearing the birth date failed with HTTP ${cleared.status()}`).toBeTruthy();

  await page.goto("/life");
  await expect(h1(page)).toBeVisible();
  const note = page.getByRole("region", { name: "Add your birth date to begin" });
  await expect(note).toBeVisible();
  await expect(note.getByText("one row for each year of your life and one square for each week", { exact: false })).toBeVisible();
  await expect(page.getByRole("list", { name: "Years of your life" })).toHaveCount(0);
  await fits(page, "life without a birth date");

  await note.getByRole("link", { name: "Add your birth date" }).click();
  await expect(page).toHaveURL(/\/settings#life$/);
  const pane = page.getByRole("region", { name: "Life in weeks", exact: true });
  await expect(pane.getByRole("group", { name: "Birth date" })).toBeVisible();
  await expect(pane.getByText("Not set yet. Life in weeks needs it to draw your grid.", { exact: false })).toBeVisible();
  await pane.getByRole("link", { name: "Open Life in weeks" }).click();
  await expect(page).toHaveURL(/\/life$/);
  await expect(page.getByRole("region", { name: "Add your birth date to begin" })).toBeVisible();
});

test("Life in weeks draws the weeks from the birth date and counts the weeks written", async ({ page }, testInfo) => {
  await page.goto("/dashboard");
  const nav = await reviewLinks(page);
  await expect(nav.getByRole("link")).toHaveText(["This week", "This year", "Life in weeks"]);
  await nav.getByRole("link", { name: "Life in weeks" }).click();
  await expect(page).toHaveURL(/\/life$/);
  await expect(h1(page)).toBeFocused();
  if (!phoneWidth(page)) await expect((await reviewLinks(page)).getByRole("link", { name: "Life in weeks" })).toHaveAttribute("aria-current", "page");

  const leaf = page.getByRole("region", { name: "Your life in weeks" });
  const shownToday = pathDay(new URL((await leaf.getByRole("link", { name: "Open today’s page" }).getAttribute("href"))!, page.url()).href, "/journal/");
  const state = lifeWeeks(backup.settings.birthDate, shownToday, backup.dailyEntries.map((entry) => entry.date));
  expect(state.kind).toBe("ready");
  const weeks = (state as { weeks: LifeWeeks }).weeks;
  expect(weeks.written).toBe(1);
  await expect(leaf.getByText(lifeSummary(weeks), { exact: true })).toBeVisible();
  for (const label of ["Weeks lived", "Weeks you wrote in", "This week", "Weeks to come"]) await expect(leaf.getByRole("listitem").filter({ hasText: label })).toBeVisible();
  const rows = leaf.getByRole("list", { name: "Years of your life" });
  const shown = Math.min(weeks.rows, weeks.current.age + 11);
  await expect(rows.getByRole("listitem")).toHaveCount(shown);
  await expect(rows.locator("svg[aria-hidden='true']")).toHaveCount(shown);
  await expect(rows.locator("[tabindex='0']")).toHaveCount(1);
  await fits(page, "life with a birth date");

  const row = (age: number) => rows.locator(`[data-age="${age}"]`);
  await row(0).hover();
  await expect(leaf.getByText(lifeRowLabel(weeks, 0), { exact: true })).toBeVisible();
  await leaf.getByRole("link", { name: "Open today’s page" }).focus();
  await page.keyboard.press("Tab");
  await expect(row(weeks.current.age)).toBeFocused();
  await expect(row(weeks.current.age)).toHaveAccessibleName(lifeRowLabel(weeks, weeks.current.age));
  await page.keyboard.press("ArrowDown");
  await expect(row(weeks.current.age + 1)).toBeFocused();
  await expect(row(weeks.current.age + 1)).toHaveAttribute("tabindex", "0");
  await expect(row(weeks.current.age)).toHaveAttribute("tabindex", "-1");
  await expect(leaf.getByText(lifeRowLabel(weeks, weeks.current.age + 1), { exact: true })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(row(0)).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(row(10)).toBeFocused();
  await page.keyboard.press("End");
  await expect(row(shown - 1)).toBeFocused();
  if (shown < weeks.rows) {
    await page.keyboard.press("Tab");
    const more = leaf.getByRole("button", { name: `Show the years to ${weeks.rows}` });
    await expect(more).toBeFocused();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(leaf.getByRole("button", { name: "Show fewer years" })).toHaveAttribute("aria-expanded", "true");
    await expect(rows.getByRole("listitem")).toHaveCount(weeks.rows);
  }
  await expect(row(weeks.rows - 1)).toHaveAccessibleName(/weeks to come\.$/);
  await page.keyboard.press("Tab");
  const byYear = leaf.locator("summary", { hasText: "Weeks written by year" });
  await expect(byYear).toBeFocused();

  await page.keyboard.press("Enter");
  const table = leaf.getByRole("table");
  await expect(table).toBeVisible();
  await expect(table.locator("tbody tr")).toHaveCount(weeks.years.length);
  const written = weeks.years.find((year) => year.written > 0)!;
  await expect(table.locator("tbody tr").nth(written.age).locator("td").nth(2)).toHaveText("1");
  await expect(table.locator("tbody tr").nth(weeks.current.age).locator("th")).toHaveText(`${weeks.current.age}, this year`);
  await fits(page, "life with the table open");

  const path = testInfo.outputPath("life.png");
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach("life", { path, contentType: "image/png" });

  await leaf.getByRole("link", { name: "Open today’s page" }).click();
  await expect(page).toHaveURL(new RegExp(`/journal/${weeks.today}$`));
});

test("the year review links to Life in weeks", async ({ page }) => {
  const year = new Date().getFullYear();
  await page.goto(`/year/${year}`);
  await expect(page.getByRole("heading", { level: 1, name: `${year} in review`, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "See your life in weeks" }).click();
  await expect(page).toHaveURL(/\/life$/);
  await expect(h1(page)).toBeVisible();
  await expect(page.getByRole("list", { name: "Years of your life" })).toBeVisible();
});
