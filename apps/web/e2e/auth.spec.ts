import { expect, test } from "@playwright/test";

test("signed-out deep route preserves redirect_url for hosted sign-in", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    const signInRequest = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.origin !== new URL(baseURL!).origin && url.searchParams.has("redirect_url");
    });
    await page.goto("/thoughts/new?from=deep-link");
    const target = new URL((await signInRequest).url());
    expect(target.searchParams.get("redirect_url")).toBe(new URL("/thoughts/new?from=deep-link", baseURL).href);
  } finally {
    await context.close();
  }
});
