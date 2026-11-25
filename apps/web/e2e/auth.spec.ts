import { expect, test } from "@playwright/test";

for (const route of ["/thoughts/new?from=deep-link"] as const) {
  test(`signed-out deep route opens Dearo sign-in and preserves its return URL`, async ({ browser, baseURL }) => {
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

test("sign-up remains on Dearo", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await page.goto("/sign-in");
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL((url) => url.origin === new URL(baseURL!).origin);
    await expect(page).toHaveURL(/\/sign-up(?:\/|$)/);
    await expect(page.getByRole("heading", { name: "Start your journal." })).toBeVisible();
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
    await page.route("**/api/auth/resend-verification", (route) => route.fulfill({ status: 202 }));
    await page.goto("/verify-email#token=abc");
    await page.getByLabel("Password").fill("synthetic-password-1");
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page.getByLabel("Password")).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveText("This link has expired.");
    await expect(page.getByText("Enter your email to get a new link.")).toBeVisible();
    // The password field that had focus is gone, so focus lands on the Email field of the resend form.
    await expect(page.getByLabel("Email")).toBeFocused();
    await page.getByLabel("Email").fill("synthetic@example.test");
    await page.getByRole("button", { name: "Send a new link" }).click();
    await expect(page.getByRole("status")).toHaveText("If that address is waiting for verification, a new link is on its way. It lasts 24 hours.");
    await expect(page.locator("main h1")).toBeFocused();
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

// Needs the app running with Cloudflare's always-pass test site key (1x00000000000000000000AA), whose token is XXXX.DUMMY.TOKEN.XXXX.
test.describe("bot check", () => {
  test.skip(process.env.DAYBOOK_E2E_TURNSTILE !== "1", "needs the app started with the Turnstile test site key");

  test("bot check token is sent and renewed after an error", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const page = await context.newPage();
      const bodies: string[] = [];
      let fail = true;
      await page.route("**/api/auth/register", async (route) => {
        bodies.push(route.request().postData() ?? "");
        if (fail) return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "bot_check_failed", message: "The bot check didn't pass. Try it again." } }) });
        await route.fulfill({ status: 202, contentType: "application/json", body: "{}" });
      });
      await page.goto("/sign-up");
      await page.getByLabel("Name").fill("Synthetic Tester");
      await page.getByLabel("Email").fill("synthetic@example.test");
      await page.getByLabel("Password").fill("synthetic-password-1");
      await page.getByLabel(/13 or older/).check();
      const create = page.getByRole("button", { name: "Create account" });
      await expect(create).toBeEnabled();
      // The always-pass key hands out the same token every time, so count widget resets to prove spent() ran.
      // Wrapped after load: trapping window.turnstile before Cloudflare's script runs breaks the script.
      await page.evaluate(() => {
        const w = window as unknown as { __resets: number; turnstile: { reset: (id: string) => void } };
        w.__resets = 0;
        const reset = w.turnstile.reset.bind(w.turnstile);
        w.turnstile.reset = (id: string) => { w.__resets += 1; reset(id); };
      });
      await create.click();
      await expect(page.getByRole("alert").filter({ hasText: "The bot check didn't pass. Try it again." })).toBeVisible();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toContain("\"botCheckToken\":\"XXXX.DUMMY.TOKEN.XXXX\"");

      // The spent token was cleared and the widget asked for a new one.
      expect(await page.evaluate(() => (window as unknown as { __resets: number }).__resets)).toBe(1);
      fail = false;
      await expect(create).toBeEnabled();
      await create.click();
      await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toContain("\"botCheckToken\":\"XXXX.DUMMY.TOKEN.XXXX\"");
    } finally {
      await context.close();
    }
  });

  test("both resend-verification forms send the bot check token", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const page = await context.newPage();
      const bodies: string[] = [];
      await page.route("**/api/auth/resend-verification", async (route) => {
        bodies.push(route.request().postData() ?? "");
        await route.fulfill({ status: 202, contentType: "application/json", body: "{}" });
      });
      await page.route("**/api/auth/sign-in", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "email_unverified", message: "Verify your email first." } }) }));

      await page.goto("/verify-email#token=");
      await page.getByLabel("Email").fill("synthetic@example.test");
      const send = page.getByRole("button", { name: "Send a new link" });
      await expect(send).toBeEnabled();
      await send.click();
      await expect(page.getByRole("status").filter({ hasText: "a new link is on its way" })).toBeVisible();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toContain("\"botCheckToken\":\"XXXX.DUMMY.TOKEN.XXXX\"");

      await page.goto("/sign-in");
      await page.getByLabel("Email").fill("synthetic@example.test");
      await page.getByLabel("Password").fill("synthetic-password-1");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      const resend = page.getByRole("button", { name: "Resend verification email" });
      await expect(resend).toBeEnabled();
      await resend.click();
      await expect(page.getByRole("alert").filter({ hasText: "Verification email sent" })).toBeVisible();
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toContain("\"botCheckToken\":\"XXXX.DUMMY.TOKEN.XXXX\"");
    } finally {
      await context.close();
    }
  });

  test("sign-in shows the bot check when the API asks for one, then sends its token", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const page = await context.newPage();
      const bodies: string[] = [];
      await page.route("**/api/auth/sign-in", async (route) => {
        bodies.push(route.request().postData() ?? "");
        if (bodies.length === 1) return route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: { code: "bot_check_required", message: "Too many sign-in attempts for this email. Complete the bot check, then sign in again." } }) });
        await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "invalid_credentials", message: "Invalid email or password." } }) });
      });
      await page.goto("/sign-in");
      await expect(page.locator(".bot-check")).toHaveCount(0);
      await page.getByLabel("Email").fill("synthetic@example.test");
      await page.getByLabel("Password").fill("synthetic-password-1");
      const signIn = page.getByRole("button", { name: "Sign in", exact: true });
      await signIn.click();
      await expect(page.getByRole("alert").filter({ hasText: "Complete the bot check" })).toBeVisible();
      expect(bodies[0]).not.toContain("botCheckToken");
      await expect(page.locator(".bot-check")).toHaveCount(1);
      await expect(signIn).toBeEnabled();
      await signIn.click();
      await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password." })).toBeVisible();
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toContain("\"botCheckToken\":\"XXXX.DUMMY.TOKEN.XXXX\"");
    } finally {
      await context.close();
    }
  });

  test("bot check shows a message when the widget script is blocked", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const page = await context.newPage();
      await page.route("https://challenges.cloudflare.com/**", (route) => route.abort());
      await page.goto("/forgot-password");
      await expect(page.getByRole("alert").filter({ hasText: "The bot check couldn't load" })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  for (const size of [{ width: 375, height: 812 }, { width: 320, height: 640 }]) {
    test(`bot check widget fits the sign-up card at ${size.width}px`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ baseURL, viewport: size, storageState: { cookies: [], origins: [] } });
      try {
        const page = await context.newPage();
        await page.goto("/sign-up");
        await page.getByLabel("Name").fill("Synthetic Tester");
        await page.getByLabel("Email").fill("synthetic@example.test");
        await page.getByLabel("Password").fill("synthetic-password-1");
        await page.getByLabel(/13 or older/).check();
        await expect(page.getByRole("button", { name: "Create account" })).toBeEnabled();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        // Cloudflare puts its iframe in a closed shadow root, so measure the widget's host element instead.
        const widget = await page.locator(".daybook-auth-form .bot-check > div").boundingBox();
        const form = await page.locator(".daybook-auth-form").boundingBox();
        expect(widget).not.toBeNull();
        expect(form).not.toBeNull();
        expect(widget!.height).toBeGreaterThan(100); // compact (150×140), not normal (300×65)
        expect(widget!.x).toBeGreaterThanOrEqual(form!.x);
        expect(widget!.x + widget!.width).toBeLessThanOrEqual(form!.x + form!.width);
      } finally {
        await context.close();
      }
    });
  }
});
