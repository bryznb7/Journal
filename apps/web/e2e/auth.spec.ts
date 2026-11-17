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
    let body = "";
    await page.route("**/api/auth/register", async (route) => {
      calls += 1;
      body = route.request().postData() ?? "";
      await route.fulfill({ status: 202, contentType: "application/json", body: "{}" });
    });
    await page.goto("/sign-up");
    await page.getByLabel("Name").fill("Synthetic Tester");
    await page.getByLabel("Email").fill("synthetic@example.test");
    await page.getByLabel("Password").fill("synthetic-password-1");
    await page.getByLabel(/13 or older/).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("status").filter({ hasText: "synthetic@example.test" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    await expect(page.getByLabel("Password")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeFocused();
    expect(calls).toBe(1);
    expect(body).toContain("\"ageConfirmed\":true");

    await page.getByRole("button", { name: "Use a different email" }).click();
    await expect(page.getByLabel("Password")).toHaveValue("");
    await expect(page.getByLabel("Email")).toBeFocused();
  } finally {
    await context.close();
  }
});

test("verify link asks for the sign-up password and signs in", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    let body: unknown = null;
    let wrong = true;
    await page.route("**/api/auth/verify", async (route) => {
      body = route.request().postDataJSON();
      if (wrong) return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "wrong_password", message: "That password doesn't match the one chosen at sign-up." } }) });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: "u1", email: "synthetic@example.test", name: "Synthetic Tester" }) });
    });
    await page.route("**/dashboard", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>dashboard</title>" }));
    await page.goto("/verify-email#token=abc");
    await expect(page.getByLabel("Password")).toBeVisible();
    await expect(page.getByRole("button", { name: "Verify and sign in" })).toBeVisible();
    expect(new URL(page.url()).hash).toBe("");
    expect(body).toBeNull();

    await page.getByLabel("Password").fill("wrong-password-1");
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    // Filtered: Next.js also renders an empty role=alert route announcer.
    await expect(page.getByRole("alert").filter({ hasText: "That password doesn't match the one chosen at sign-up." })).toBeVisible();
    await expect(page.getByLabel("Password")).toHaveValue("wrong-password-1");

    wrong = false;
    await page.getByLabel("Password").fill("synthetic-password-1");
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(body).toEqual({ token: "abc", purpose: "verify", password: "synthetic-password-1" });
  } finally {
    await context.close();
  }
});

test("an expired verify link drops the password form and offers a new link", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await page.route("**/api/auth/verify", (route) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "invalid_token", message: "This link has expired." } }) }));
    await page.goto("/verify-email#token=abc");
    await page.getByLabel("Password").fill("synthetic-password-1");
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page.getByLabel("Password")).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveText("This link has expired.");
    await expect(page.getByText("Enter your email to get a new link.")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("an email-change link still verifies on load with no password field",async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    let body: unknown = null;
    await page.route("**/api/auth/verify", async (route) => {
      body = route.request().postDataJSON();
      await route.fulfill({ status: 204 });
    });
    await page.goto("/verify-email#token=abc&purpose=email");
    await expect(page.getByRole("status")).toHaveText("Email verified. You can sign in now.");
    await expect(page.getByLabel("Password")).toHaveCount(0);
    expect(body).toEqual({ token: "abc", purpose: "email" });
  } finally {
    await context.close();
  }
});
