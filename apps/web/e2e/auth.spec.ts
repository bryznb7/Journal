import { expect, test } from "@playwright/test";

for (const [name, route] of [["Next", "/thoughts/new?from=deep-link"], ["legacy", "/legacy/#/thoughts"]] as const) {
  test(`signed-out ${name} deep route opens Daybook sign-in and preserves its return URL`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const page = await context.newPage();
      const signInRequest = page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.pathname === "/sign-in" && url.searchParams.has("redirect_url");
      });
      await page.goto(route);
      const target = new URL((await signInRequest).url());
      expect(target.origin).toBe(new URL(baseURL!).origin);
      expect(target.searchParams.get("redirect_url")).toBe(new URL(route, baseURL).href);
      await expect(page.getByRole("heading", { name: "Write a better tomorrow." })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    } finally {
      await context.close();
    }
  });
}

test("sign-up remains on Daybook", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await page.goto("/sign-in");
    await page.getByRole("link", { name: "Sign up" }).click();
    await expect(page).toHaveURL((url) => url.origin === new URL(baseURL!).origin);
    await expect(page).toHaveURL(/\/sign-up(?:\/|$)/);
    await expect(page.getByRole("heading", { name: "Start your Daybook." })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await context.close();
  }
});
