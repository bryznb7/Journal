import { expect, test } from "@playwright/test";

for (const route of ["/thoughts/new?from=deep-link"] as const) {
  test(`signed-out deep route opens Daybook sign-in and preserves its return URL`, async ({ browser, baseURL }) => {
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
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL((url) => url.origin === new URL(baseURL!).origin);
    await expect(page).toHaveURL(/\/sign-up(?:\/|$)/);
    await expect(page.getByRole("heading", { name: "Start your Daybook." })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await context.close();
  }
});

test("sign-up success is prominent and cannot resubmit", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    let calls = 0;
    await page.route("**/api/auth/register", async (route) => {
      calls += 1;
      await route.fulfill({ status: 202, contentType: "application/json", body: "{}" });
    });
    await page.goto("/sign-up");
    await page.getByLabel("Name").fill("Synthetic Tester");
    await page.getByLabel("Email").fill("synthetic@example.test");
    await page.getByLabel("Password").fill("synthetic-password-1");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("status").filter({ hasText: "synthetic@example.test" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    await expect(page.getByLabel("Password")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeFocused();
    expect(calls).toBe(1);

    await page.getByRole("button", { name: "Use a different email" }).click();
    await expect(page.getByLabel("Password")).toHaveValue("");
    await expect(page.getByLabel("Email")).toBeFocused();
  } finally {
    await context.close();
  }
});
