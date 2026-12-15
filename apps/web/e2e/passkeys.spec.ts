import { expect, test, type APIRequestContext } from "@playwright/test";
import { authSecret, trustDevice } from "./journal";

async function removeEveryPasskey(request: APIRequestContext, origin: string, email: string, typed: string) {
  const password = await authSecret(email, typed);
  const signedIn = await request.post("/api/auth/sign-in", { headers: { origin }, data: { email, password } });
  expect(signedIn.ok(), `Sign-in failed with HTTP ${signedIn.status()}`).toBeTruthy();
  const listed = await request.get("/api/account/passkeys");
  expect(listed.ok(), `Listing passkeys failed with HTTP ${listed.status()}`).toBeTruthy();
  for (const { id } of (await listed.json()).passkeys as { id: string }[]) {
    const removed = await request.delete(`/api/account/passkeys/${id}`, { headers: { origin }, data: { password } });
    expect(removed.status()).toBe(204);
  }
}

test("a passkey is added, signs in without the password and is removed", async ({ browser, baseURL }, testInfo) => {
  const email = process.env.DAYBOOK_E2E_EMAIL;
  const password = process.env.DAYBOOK_E2E_PASSWORD;
  test.skip(!email || !password, "needs the throwaway account's credentials");
  const host = new URL(baseURL!).hostname;
  test.skip(/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("["), "passkeys need a domain name such as localhost, not an IP address");
  const origin = new URL(baseURL!).origin;
  const context = await browser.newContext({ baseURL, viewport: testInfo.project.use.viewport, storageState: { cookies: [], origins: [] } });
  try {
    await context.addInitScript(() => {
      if (window.PublicKeyCredential) Object.defineProperty(PublicKeyCredential, "isConditionalMediationAvailable", { value: async () => false });
    });
    await removeEveryPasskey(context.request, origin, email!, password!);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });

    await trustDevice(page);
    await page.goto("/settings#security");
    const block = page.getByRole("region", { name: "Passkeys" });
    await block.getByRole("button", { name: "Add a passkey" }).click();
    await expect(block.getByLabel("Current password")).toBeFocused();
    await block.getByLabel("Current password").fill(password!);
    await block.getByRole("button", { name: "Continue" }).click();
    await expect(block.getByRole("status")).toHaveText("Passkey added. You can rename it here.");
    const items = block.getByRole("list", { name: "Your passkeys" }).getByRole("listitem");
    await expect(items).toHaveCount(1);
    await expect(items).toContainText("Not used yet");
    const rename = block.getByRole("button", { name: /^Rename / });
    await expect(rename).toBeFocused();
    const name = (await rename.getAttribute("aria-label"))!.slice("Rename ".length);
    expect(name).toMatch(/^Passkey on |^Passkey$/);
    const stored = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
    expect(stored.credentials).toHaveLength(1);
    expect(stored.credentials[0].isResidentCredential).toBe(true);

    await page.getByRole("button", { name: /^Account menu for / }).click();
    await page.getByRole("region", { name: "Account" }).getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    expect((await context.request.get("/api/auth/me")).status()).toBe(401);
    const calls: string[] = [];
    page.on("request", (request) => calls.push(new URL(request.url()).pathname));
    const finished = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/passkey/finish");
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    expect((await finished).status()).toBe(200);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Unlock your journal" })).toBeVisible();
    await page.getByLabel("Password").fill(password!);
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
    expect(calls).toContain("/api/auth/passkey/begin");
    expect(calls).not.toContain("/api/auth/sign-in");
    expect((await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials[0].signCount).toBeGreaterThan(0);

    await page.goto("/settings#security");
    await expect(items).toHaveCount(1);
    await expect(items).not.toContainText("Not used yet");
    await block.getByRole("button", { name: `Remove ${name}` }).click();
    const dialog = page.getByRole("dialog", { name: `Remove ${name}?` });
    await expect(dialog.getByLabel("Current password")).toBeFocused();
    await dialog.getByLabel("Current password").fill(password!);
    await dialog.getByRole("button", { name: "Remove passkey" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(block.getByRole("status")).toHaveText(`${name} is removed.`);
    await expect(block.getByRole("heading", { name: "Passkeys" })).toBeFocused();
    await expect(items).toHaveCount(0);
    const listed = await context.request.get("/api/account/passkeys");
    expect((await listed.json()).passkeys).toEqual([]);
  } finally {
    await removeEveryPasskey(context.request, origin, email!, password!).catch(() => {});
    await context.close();
  }
});
