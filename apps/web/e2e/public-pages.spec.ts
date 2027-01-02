import { expect, request, type Browser, type Page, type Response } from "@playwright/test";
import { createHash } from "node:crypto";
import { ipHost } from "../lib/passkeys";
import { test } from "./browser";

test.use({ storageState: { cookies: [], origins: [] } });

type Probe = { __csp: string[]; __theme?: string; turnstile?: { getResponse(): string } };

const HERO = "A private daily journal, one page a day.";
const SIGN_IN = "Welcome back";
const AUTH_PAGES = [
  ["/sign-in", SIGN_IN],
  ["/sign-up", "Create your Nowment"],
  ["/forgot-password", "Reset your password"],
  ["/reset-password", "Choose a new password"],
  ["/verify-email", "Confirm your email"],
  ["/privacy", "Privacy Policy"],
  ["/terms", "Terms of Service"]
] as const;

const WIDGET_PAGES = ["/sign-up", "/forgot-password", "/verify-email"];
async function settle(page: Page, path: string) {
  if (process.env.NOWMENT_E2E_TURNSTILE !== "1" || !WIDGET_PAGES.includes(path)) return page.waitForLoadState("networkidle");
  await expect.poll(() => page.evaluate(() => (window as unknown as Probe).turnstile?.getResponse() ?? ""), { message: `${path} bot check token` }).not.toBe("");
}

async function getRoot(baseURL: string | undefined, extraHTTPHeaders?: Record<string, string>) {
  const api = await request.newContext({ baseURL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders });
  try {
    const response = await api.get("/", { maxRedirects: 0 });
    return { status: response.status(), body: await response.text(), cacheControl: response.headers()["cache-control"] ?? "" };
  } finally {
    await api.dispose();
  }
}

test("GET / depends on the session cookie and is never cached", async ({ baseURL }) => {
  const signedOut = await getRoot(baseURL);
  expect(signedOut.status).toBe(200);
  expect(signedOut.body).toContain(HERO);
  expect(signedOut.body).not.toContain("Opening Nowment");
  expect(signedOut.body).not.toContain("[owner to set");
  expect(signedOut.cacheControl).toContain("no-store");

  const hinted = await getRoot(baseURL, { cookie: "nowment_session=x" });
  expect(hinted.status).toBe(200);
  expect(hinted.body).toContain("Opening Nowment");
  expect(hinted.body).not.toContain(HERO);
  expect(hinted.cacheControl).toContain("no-store");
});

test("unknown and invalid routes return the branded 404", async ({ baseURL }) => {
  const get = async (path: string, extraHTTPHeaders?: Record<string, string>) => {
    const api = await request.newContext({ baseURL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders });
    try {
      const response = await api.get(path, { maxRedirects: 0 });
      return { status: response.status(), body: await response.text() };
    } finally {
      await api.dispose();
    }
  };
  const anonymous = await get("/no-such-page");
  expect(anonymous.status).toBe(404);
  expect(anonymous.body).toContain("Page not found.");
  expect(anonymous.body).toContain('href="/"');
  expect(anonymous.body).not.toContain('href="/dashboard"');

  const hinted = await get("/no-such-page", { cookie: "nowment_session=x" });
  expect(hinted.status).toBe(404);
  expect(hinted.body).toContain('href="/dashboard"');

  const year = await get("/year/abcd");
  expect(year.status).toBe(404);
  expect(year.body).toContain("NEXT_HTTP_ERROR_FALLBACK;404");

  for (const path of ["/journal/not-a-date", "/journal/2026-13-45", "/year/12", "/thoughts/abc"]) {
    expect((await get(path)).status, path).toBe(404);
    expect((await get(path, { cookie: "nowment_session=x" })).status, `${path} with the cookie hint`).toBe(404);
  }
  for (const path of ["/journal/2026-12-08", "/year/2026", "/thoughts/new"]) expect((await get(path)).status, path).toBe(200);
});

test("expired verification link offers a new one", async ({ page }) => {
  const bodies: unknown[] = [];
  await page.route("**/api/auth/resend-verification", async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, contentType: "application/json", body: "{}" });
  });
  await page.goto("/verify-email#token=not-a-real-token&email=synthetic%40example.test");
  await page.getByLabel("Password").fill("synthetic-password-1");
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(page.getByText("This link is invalid or expired.")).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill("synthetic@example.test");
  await page.getByRole("button", { name: "Send a new link" }).click();
  await expect(page.getByText("If that address is waiting for verification, a new link is on its way. It lasts 24 hours.")).toBeVisible();
  const botCheckToken = process.env.NOWMENT_E2E_TURNSTILE === "1" ? "XXXX.DUMMY.TOKEN.XXXX" : "";
  expect(bodies).toEqual([{ email: "synthetic@example.test", botCheckToken }]);

  await page.goto("about:blank");
  await page.goto("/verify-email#token=x&purpose=email");
  await expect(page.getByRole("heading", { level: 1, name: "Confirm your email" })).toBeVisible();
  await expect(page.getByText("This link is invalid or expired.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send a new link" })).toHaveCount(0);
});

test("the manifest and its icons are served without a session", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  const manifest = await response.json();
  for (const icon of manifest.icons) expect((await request.get(icon.src, { maxRedirects: 0 })).status()).toBe(200);
});

test("the service worker script is served as JavaScript", async ({ request }) => {
  const response = await request.get("/sw.js", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("javascript");
});

test("an offline navigation shows the offline page in the stored theme and Try again comes back", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL, DESKTOP);
  try {
    await page.addInitScript(() => {
      (window as unknown as Probe).__csp = [];
      document.addEventListener("securitypolicyviolation", (e) => (window as unknown as Probe).__csp.push(e.violatedDirective));
    });
    await page.goto("/sign-in");
    await page.evaluate(() => localStorage.setItem("nowment:theme", JSON.stringify({ appearanceMode: "dark" })));
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await context.setOffline(true);
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { level: 1, name: "Can't reach Nowment" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    expect(await page.evaluate(() => document.fonts.ready.then((fonts) => [...fonts].find((font) => font.family === "Figtree")?.status))).toBe("loaded");
    expect(await page.evaluate(() => (window as unknown as Probe).__csp.length), "offline page CSP violations").toBe(0);
    expect(await page.evaluate("typeof reload")).toBe("function");
    await page.evaluate("window.removeEventListener('online', reload)");
    await context.setOffline(false);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1, name: SIGN_IN })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("the worker caches only the offline page, its icon, its two scripts and its two fonts", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: process.env.NOWMENT_E2E_STORAGE_STATE });
  try {
    const page = await context.newPage();
    await page.goto("/dashboard");
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    for (const path of ["/dashboard", "/journal"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
    }
    const cached = await page.evaluate(async () => {
      const paths: string[] = [];
      for (const name of (await caches.keys()).filter((key) => key.startsWith("nowment-"))) {
        for (const request of await (await caches.open(name)).keys()) paths.push(new URL(request.url).pathname);
      }
      return paths.sort();
    });
    expect(cached).toEqual(["/fonts/Figtree-Variable.woff2", "/fonts/Literata-Variable.woff2", "/icon-192.png", "/offline-theme.js", "/offline.html", "/offline.js"]);
  } finally {
    await context.close();
  }
});

test("legacy hash without a session goes to sign-in with the deep link", async ({ page }) => {
  await page.goto("/#/journal/2026-09-07");
  await page.waitForURL(/\/sign-in\?/);
  expect(new URL(page.url()).searchParams.get("redirect_url")).toContain("/journal/2026-09-07");
});

test("signed-in visitors keep legacy deep links and reach the dashboard", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: process.env.NOWMENT_E2E_STORAGE_STATE });
  try {
    const page = await context.newPage();
    await page.goto("/#/journal/2026-09-07");
    await page.waitForURL((url) => url.pathname === "/journal/2026-09-07");
    await page.goto("/");
    await page.waitForURL((url) => url.pathname === "/dashboard");
  } finally {
    await context.close();
  }
});

test("stale cookie on / lands on sign-in without a loop", async ({ context, page, baseURL }) => {
  await context.addCookies([{ name: "nowment_session", value: "stale", url: baseURL }]);
  const signIns: string[] = [];
  page.on("request", (sent) => {
    if (sent.isNavigationRequest() && sent.frame() === page.mainFrame() && new URL(sent.url()).pathname === "/sign-in") signIns.push(sent.url());
  });
  await context.route(/\/sign-in\?/, async (route) => {
    if (route.request().resourceType() === "document") await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in\?/);
  expect(new URL(page.url()).searchParams.get("redirect_url")).toContain("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: SIGN_IN })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).pathname).toBe("/sign-in");
  expect(signIns).toHaveLength(1);
});

test("stale cookie never redirects an auth page", async ({ context, page, baseURL }) => {
  await context.addCookies([{ name: "nowment_session", value: "stale", url: baseURL }]);
  for (const [route, h1] of AUTH_PAGES) {
    await page.goto(route);
    await settle(page, route);
    expect(new URL(page.url()).pathname).toBe(route);
    await expect(page.getByRole("heading", { level: 1, name: h1 })).toBeVisible();
  }
});

test("legal pages render and show the contact or its fallback", async ({ baseURL }) => {
  const email = (process.env.NOWMENT_E2E_EXPECT_CONTACT ?? "").trim();
  for (const [route, h1] of [["/privacy", "Privacy Policy"], ["/terms", "Terms of Service"]] as const) {
    const api = await request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const response = await api.get(route, { maxRedirects: 0 });
      const body = await response.text();
      expect(response.status(), route).toBe(200);
      expect(body, route).toContain(h1);
      expect(body, route).toContain("Effective ");
      if (email) expect(body, route).toContain(`href="mailto:${email}"`);
      else {
        expect(body, route).toContain("Contact details have not been set up for this installation yet.");
        expect(body, route).not.toContain('href="mailto:');
      }
    } finally {
      await api.dispose();
    }
  }
});

test("security.txt is served without a session and with a stale one", async ({ context, request, baseURL }) => {
  const email = (process.env.NOWMENT_E2E_EXPECT_CONTACT ?? "").trim();
  test.skip(!email, "NOWMENT_E2E_EXPECT_CONTACT is unset");
  await context.addCookies([{ name: "nowment_session", value: "stale", url: baseURL }]);
  for (const api of [request, context.request]) {
    const response = await api.get("/.well-known/security.txt", { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/plain");
    expect(await response.text()).toContain(`Contact: mailto:${email}\n`);
  }
});

test("sign-up notes the terms; its only checkbox is the age confirmation", async ({ page }) => {
  await page.goto("/sign-up");
  const form = page.locator("form");
  await expect(form).toContainText("By creating an account you agree to the Terms and the Privacy Policy.");
  await expect(form.getByRole("link", { name: "Terms", exact: true })).toHaveAttribute("href", "/terms");
  await expect(form.getByRole("link", { name: "Privacy Policy", exact: true })).toHaveAttribute("href", "/privacy");
  await expect(page.locator("form input[type=checkbox]")).toHaveCount(1);
  await expect(page.getByLabel(/13 or older/)).toHaveAttribute("type", "checkbox");
});

const PAGES = [
  ["/", "Nowment", HERO],
  ["/sign-in", "Sign in – Nowment", SIGN_IN],
  ["/sign-up", "Create account – Nowment", "Create your Nowment"],
  ["/forgot-password", "Reset password – Nowment", "Reset your password"],
  ["/reset-password", "Choose a new password – Nowment", "Choose a new password"],
  ["/verify-email", "Confirm your email – Nowment", "Confirm your email"],
  ["/privacy", "Privacy Policy – Nowment", "Privacy Policy"],
  ["/terms", "Terms of Service – Nowment", "Terms of Service"],
  ["/help", "Help – Nowment", "Help"],
  ["/delete-account", "Delete your account – Nowment", "Delete your Nowment account"]
] as const;
type Mode = "light" | "dark";
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 360, height: 740 };

async function open(browser: Browser, baseURL: string | undefined, viewport: { width: number; height: number }, mode?: Mode, colorScheme?: "dark") {
  const context = await browser.newContext({ baseURL, viewport, colorScheme, storageState: { cookies: [], origins: [] } });
  if (mode) await context.addInitScript((m) => localStorage.setItem("nowment:theme", JSON.stringify({ appearanceMode: m })), mode);
  return { context, page: await context.newPage() };
}

async function inspectShell(page: Page) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  return page.evaluate(() => {
    const parse = (value: string) => {
      const nums = value.match(/-?\d*\.?\d+(?:e-?\d+)?/g)?.map(Number) ?? [];
      if (value.startsWith("color(srgb")) return { rgb: nums.slice(0, 3).map((n) => n * 255), a: nums[3] ?? 1 };
      if (value.startsWith("rgb")) return { rgb: nums.slice(0, 3), a: nums[3] ?? 1 };
      throw new Error(`unsupported colour ${value}`);
    };
    const lum = ([r, g, b]: number[]) => {
      const [x, y, z] = [r, g, b].map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * x + 0.7152 * y + 0.0722 * z;
    };
    const contrast = (el: Element) => {
      let bg = [255, 255, 255];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c.a > 0) { bg = c.rgb; break; }
      }
      const [hi, lo] = [lum(parse(getComputedStyle(el).color).rgb), lum(bg)].sort((a, b) => b - a);
      return (hi + 0.05) / (lo + 0.05);
    };
    const box = (el: Element) => el.getBoundingClientRect();
    const visible = (el: Element) => { const r = box(el); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
    const q = (s: string) => document.querySelector(s)!;
    const all = (s: string) => [...document.querySelectorAll(s)];
    const radios = all("[role=radio]");
    const checked = radios.filter((r) => r.getAttribute("aria-checked") === "true");
    const target = (el: Element) => (el.matches("input[type=checkbox]") && el.closest("label")) || el;
    const small = all("a, button, input, [role=radio]").filter(visible)
      .filter((el) => box(target(el)).height < 43.5 || (el.getAttribute("role") === "radio" && box(el).width < 43.5))
      .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 20)} ${Math.round(box(el).width)}x${Math.round(box(el).height)}`);
    const textEls = [q("h1"), document.querySelector("h1 + p"), ...all("header nav a").filter(visible), q("footer p"), ...all("footer [role=radio] span").filter((el) => box(el).width > 2)].filter((el): el is Element => !!el);
    const h1 = getComputedStyle(q("h1")), main = getComputedStyle(q("main"));
    return {
      title: document.title,
      theme: document.documentElement.dataset.theme,
      h1Count: all("h1").length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      brand: !!q("header a[href='/']"),
      toggle: !!q("footer [role=radiogroup][aria-label=Appearance]"),
      footerText: (q("footer") as HTMLElement).innerText,
      footerInteractive: all("footer a, footer button, footer [role=radio]").length,
      footerLinks: all("footer a").map((a) => a.getAttribute("href")),
      small,
      hiddenFocusable: all("[aria-hidden='true'] :is(a,button,input,select,textarea,[tabindex])").length,
      radioCount: radios.length,
      checkedCount: checked.length,
      checkedName: checked[0]?.textContent?.trim(),
      tabbable: radios.filter((r) => r.getAttribute("tabindex") === "0").map((r) => r.getAttribute("aria-checked")),
      lowContrast: textEls.map((el) => [el.textContent?.trim().slice(0, 24), contrast(el)] as const).filter(([, c]) => c < 4.5),
      same: {
        h1: h1.fontFamily,
        header: box(q("header")).height,
        brandLeft: box(q("header a[href='/']")).left,
        main: [main.maxWidth, main.paddingLeft],
        footer: (q("footer") as HTMLElement).innerText
      }
    };
  });
}

for (const viewport of [DESKTOP, PHONE]) {
  for (const mode of ["light", "dark"] as const) {
    test(`public pages share one shell at ${viewport.width}px in ${mode}`, async ({ browser, baseURL }) => {
      const { context, page } = await open(browser, baseURL, viewport, mode);
      try {
        const shared: unknown[] = [];
        for (const [route, title, h1] of PAGES) {
          await page.goto(route);
          await expect(page.getByRole("heading", { level: 1, name: h1 })).toBeVisible();
          await expect(page.locator("[role=radio][aria-checked=true]")).toHaveText(mode === "light" ? "Light" : "Dark");
          const r = await inspectShell(page);
          const at = `${route} ${viewport.width} ${mode}`;
          expect(r.theme, at).toBe(mode);
          expect(r.title, at).toBe(title);
          expect(r.h1Count, at).toBe(1);
          expect(r.overflow, at).toBeLessThanOrEqual(0);
          expect(r.brand && r.toggle, at).toBe(true);
          expect(r.footerText, at).toContain("A private daily journal.");
          expect(r.footerText, at).toContain("©");
          expect(r.footerInteractive, at).toBe(6);
          expect(r.footerLinks, at).toEqual(["/help", "/privacy", "/terms"]);
          expect(r.small, at).toEqual([]);
          expect(r.hiddenFocusable, at).toBe(0);
          expect(r.radioCount, at).toBe(3);
          expect(r.checkedCount, at).toBe(1);
          expect(r.checkedName, at).toBe(mode === "light" ? "Light" : "Dark");
          expect(r.tabbable, at).toEqual(["true"]);
          expect(r.lowContrast, at).toEqual([]);
          shared.push(r.same);
        }
        for (const same of shared) expect(same).toEqual(shared[0]);
      } finally {
        await context.close();
      }
    });
  }
}

test("the landing header shows the N mark with its dot in each theme's red", async ({ browser, baseURL }, testInfo) => {
  for (const [mode, red] of [["light", "rgb(217, 58, 63)"], ["dark", "rgb(240, 113, 116)"]] as const) {
    const { context, page } = await open(browser, baseURL, DESKTOP, mode);
    try {
      await page.goto("/");
      const home = page.getByRole("banner").getByRole("link", { name: "Nowment" });
      await expect(home.locator("svg.logo-mark path")).toHaveCount(2);
      expect(await home.locator(".logo-mark-dot").evaluate((dot) => getComputedStyle(dot).fill)).toBe(red);
      await page.getByRole("banner").screenshot({ path: testInfo.outputPath(`after-${mode}.png`) });
    } finally {
      await context.close();
    }
  }
});

test("the signed-out landing page shows the site notice in both themes", async ({ browser, baseURL }, testInfo) => {
  const notice = process.env.NOWMENT_E2E_EXPECT_NOTICE;
  test.skip(!notice, "NOWMENT_E2E_EXPECT_NOTICE is unset");
  for (const [mode, file] of [["light", "after.png"], ["dark", "after-dark.png"]] as const) {
    const { context, page } = await open(browser, baseURL, DESKTOP, mode);
    try {
      await page.goto("/");
      await expect(page.getByRole("status")).toHaveText(notice!);
      await page.screenshot({ path: testInfo.outputPath(file) });
    } finally {
      await context.close();
    }
  }
});

test("unseeded visitors get System and the system colour scheme", async ({ browser, baseURL }) => {
  const bodyBg = async (mode?: Mode, colorScheme?: "dark") => {
    const { context, page } = await open(browser, baseURL, DESKTOP, mode, colorScheme);
    try {
      await page.goto("/sign-in");
      await expect(page.getByRole("radio", { name: mode === "dark" ? "Dark" : "System" })).toHaveAttribute("aria-checked", "true");
      return await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    } finally {
      await context.close();
    }
  };
  const seeded = await bodyBg("dark");
  expect(await bodyBg(undefined, "dark")).toBe(seeded);
});

test("toggle is local, persistent and keyboard-operable", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL, DESKTOP);
  try {
    const urls: string[] = [];
    page.on("request", (request) => urls.push(request.url()));
    await page.goto("/sign-in");
    const radio = (name: string) => page.getByRole("radio", { name });
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    await radio("Dark").click();
    expect(await theme()).toBe("dark");
    await expect(radio("Dark")).toHaveAttribute("aria-checked", "true");
    expect(await page.evaluate(() => localStorage.getItem("nowment:theme"))).toBe('{"appearanceMode":"dark"}');
    expect(urls.filter((u) => u.includes("/api/"))).toEqual([]);
    await page.reload();
    expect(await theme()).toBe("dark");
    await expect(radio("Dark")).toHaveAttribute("aria-checked", "true");
    await radio("Dark").focus();
    await page.keyboard.press("ArrowRight");
    await expect(radio("System")).toBeFocused();
    await expect(radio("System")).toHaveAttribute("aria-checked", "true");
    expect(await theme()).toBe("system");
    await page.keyboard.press("ArrowRight");
    await expect(radio("Light")).toBeFocused();
    expect(await theme()).toBe("light");
  } finally {
    await context.close();
  }
});

test("phone layout", async ({ browser, baseURL }) => {
  const phone = await open(browser, baseURL, PHONE);
  try {
    await phone.page.goto("/");
    await expect(phone.page.locator("header nav a[href=\"/sign-in\"]")).toBeVisible();
    await expect(phone.page.locator("header nav a[href=\"/sign-up\"]")).toBeHidden();
    const labelWidth = await phone.page.locator("footer [role=radio] span", { hasText: "Light" }).evaluate((el) => el.getBoundingClientRect().width);
    expect(labelWidth).toBeLessThanOrEqual(2);
    for (const href of ["/sign-up", "/sign-in", "/help#invitation"]) {
      await expect(phone.page.locator(`main a[href="${href}"]`)).toHaveCount(2);
      const hero = phone.page.locator(`main section[aria-labelledby="landing-title"] a[href="${href}"]`);
      await expect(hero).toHaveCount(1);
      const box = await hero.boundingBox();
      expect(box, href).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(PHONE.height);
    }
    const closing = phone.page.locator("main > :last-child");
    await expect(closing.getByRole("heading", { level: 2, name: "Start your first page." })).toBeVisible();
    await expect(closing.locator("a")).toHaveCount(3);
    await expect(closing.locator("a[href=\"/privacy\"]")).toHaveCount(0);
    await expect(closing.locator("a.primary")).toHaveAttribute("href", "/help#invitation");
  } finally {
    await phone.context.close();
  }
  for (const mode of ["light", "dark"] as const) {
    const { context, page } = await open(browser, baseURL, DESKTOP, mode);
    try {
      await page.goto("/");
      await expect(page.locator("main section[aria-labelledby=\"landing-title\"] a[href=\"/sign-in\"]")).toBeVisible();
      await expect(page.locator("footer [role=radio] span", { hasText: "Light" })).toBeVisible();
      for (const name of ["Today’s page, and the days around it.", "Everything a journal needs, nothing it doesn’t.", "Private by design.", "Start your first page."]) {
        await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
      }
      const leftover = await page.evaluate(() => ["journal", "memories", "thoughts", "wishlist"]
        .filter((n) => getComputedStyle(document.documentElement).getPropertyValue(`--c-${n}`).trim() !== ""));
      expect(leftover, mode).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

test("auth pages have one primary and the landing logs no errors", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL, DESKTOP);
  try {
    for (const path of ["/sign-in", "/sign-up", "/forgot-password", "/reset-password"]) {
      await page.goto(path);
      await expect(page.locator("h1").first()).toBeVisible();
      await expect(page.locator("button.primary:visible"), `${path} primaries`).toHaveCount(1);
    }
  } finally {
    await context.close();
  }
  for (const mode of ["light", "dark"] as const) {
    const landing = await open(browser, baseURL, DESKTOP, mode);
    try {
      const errors: string[] = [];
      landing.page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      landing.page.on("pageerror", (error) => errors.push(error.message));
      await landing.page.goto("/");
      await expect(landing.page.locator("h1").first()).toBeVisible();
      await landing.page.waitForLoadState("networkidle");
      expect(errors, `${mode} landing errors`).toEqual([]);
    } finally {
      await landing.context.close();
    }
  }
});

test("help answers the questions", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL, DESKTOP);
  try {
    const response = await page.goto("/help");
    expect(response?.status()).toBe(200);
    for (const name of ["Ask for an invitation", "Didn’t get the email?", "Forgot your password?", "How do I export my journal?", "How do I delete my account?"]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await page.goto("/help#delete");
    await expect(page.getByRole("heading", { level: 2, name: "How do I delete my account?" })).toBeInViewport();
    await page.goto("/help#invitation");
    await expect(page.getByRole("heading", { level: 2, name: "Ask for an invitation" })).toBeInViewport();
  } finally {
    await context.close();
  }
});

const NONCE_CSP = /script-src 'self' 'nonce-[A-Za-z0-9+/=]+' https:\/\/challenges\.cloudflare\.com(;|$)/;
type Header = { name: string; value: string };
const cspHeaders = async (res: { headersArray(): Header[] | Promise<Header[]> } | null) =>
  ((await res?.headersArray()) ?? []).filter((h) => h.name.toLowerCase() === "content-security-policy").map((h) => h.value);
const nonceOf = (csp: string) => /'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];

async function expectOwnScriptsOnly(res: Response | null, path: string) {
  const csp = await cspHeaders(res);
  expect(csp, `${path} CSP entries`).toHaveLength(1);
  const scripts = [...(await res!.text()).matchAll(/<script(?![^>]* src=)[^>]*>([^]*?)<\/script>/g)].map((match) => `'sha256-${createHash("sha256").update(match[1]).digest("base64")}'`);
  expect(/script-src ([^;]*)/.exec(csp[0])?.[1].split(" ").sort(), path).toEqual(["'self'", "https://challenges.cloudflare.com", ...new Set(scripts)].sort());
  expect(csp[0], path).toContain("frame-src https://challenges.cloudflare.com");
}

test("every page sends one CSP that allows its own scripts only, and reports no violation", async ({ browser, baseURL, request }, testInfo) => {
  const viewport = testInfo.project.use.viewport;
  const watch = () => {
    (window as unknown as Probe).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as Probe).__csp.push(e.violatedDirective));
  };
  const violations = (page: Page) => page.evaluate(() => (window as unknown as Probe).__csp.length);

  const signedOut = await browser.newContext({ baseURL, viewport, storageState: { cookies: [], origins: [] } });
  try {
    await signedOut.addInitScript(watch);
    const page = await signedOut.newPage();
    for (const path of ["/", "/sign-in", "/sign-up", "/forgot-password", "/verify-email", "/reset-password", "/privacy", "/terms", "/help", "/delete-account", "/no-such-page"]) {
      const res = await page.goto(path);
      if (path === "/no-such-page") expect((await cspHeaders(res))[0], path).toMatch(NONCE_CSP);
      else await expectOwnScriptsOnly(res, path);
      await settle(page, path);
      expect(await violations(page), `${path} CSP violations`).toBe(0);
    }
  } finally {
    await signedOut.close();
  }

  const signedIn = await browser.newContext({ baseURL, viewport, storageState: process.env.NOWMENT_E2E_STORAGE_STATE });
  try {
    await signedIn.addInitScript(watch);
    const page = await signedIn.newPage();
    for (const path of ["/dashboard", "/journal", "/settings", "/account", "/account/manage", "/wishlist", "/thoughts", "/memories", "/week", `/year/${new Date().getFullYear()}`, "/life"]) {
      const res = await page.goto(path);
      await expectOwnScriptsOnly(res, path);
      await page.waitForLoadState("networkidle");
      expect(await violations(page), `${path} CSP violations`).toBe(0);
    }
  } finally {
    await signedIn.close();
  }

  for (const path of ["/api/health", "/offline.html"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    const csp = await cspHeaders(res);
    expect(csp, `${path} CSP entries`).toHaveLength(1);
    expect(csp[0], path).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(csp[0], path).not.toContain("nonce-");
  }
});

test("dotted unknown paths render the nonced 404 page in the stored theme", async ({ browser, baseURL }, testInfo) => {
  const context = await browser.newContext({ baseURL, viewport: testInfo.project.use.viewport, storageState: { cookies: [], origins: [] } });
  try {
    await context.addInitScript(() => {
      (window as unknown as Probe).__csp = [];
      document.addEventListener("securitypolicyviolation", (e) => (window as unknown as Probe).__csp.push(e.violatedDirective));
      localStorage.setItem("nowment:theme", JSON.stringify({ appearanceMode: "dark" }));
      document.addEventListener("DOMContentLoaded", () => { (window as unknown as Probe).__theme = document.documentElement.dataset.theme; });
    });
    const page = await context.newPage();
    for (const path of ["/index.html", "/foo.txt"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
      await expect(page.getByRole("heading", { name: "Page not found." })).toBeVisible();
      const csp = await cspHeaders(res);
      expect(csp, `${path} CSP entries`).toHaveLength(1);
      expect(csp[0], path).toMatch(NONCE_CSP);
      await page.waitForLoadState("networkidle");
      expect(await page.evaluate(() => (window as unknown as Probe).__csp.length), `${path} CSP violations`).toBe(0);
      expect(await page.evaluate(() => (window as unknown as Probe).__theme), `${path} theme at DOMContentLoaded`).toBe("dark");
    }
  } finally {
    await context.close();
  }
});

test("loading /sign-in spends none of the passkey begin limit", async ({ browser, baseURL, page }) => {
  test.skip(ipHost(new URL(baseURL!).hostname), "passkeys need a domain name such as localhost, not an IP address");
  const own = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    for (const visitor of [page, await own.newPage()]) {
      const begins: string[] = [];
      visitor.on("request", (sent) => { if (sent.url().endsWith("/api/auth/passkey/begin")) begins.push(sent.url()); });
      await visitor.goto("/sign-in");
      await expect(visitor.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
      await visitor.waitForLoadState("networkidle");
      expect(begins).toEqual([]);
    }
  } finally {
    await own.close();
  }
});

test("/sign-in allows its own scripts only, a page rendered per visit has its own nonce, and a stored dark theme applies before paint", async ({ browser, baseURL }, testInfo) => {
  const context = await browser.newContext({ baseURL, viewport: testInfo.project.use.viewport, storageState: { cookies: [], origins: [] } });
  try {
    await context.addInitScript(() => {
      localStorage.setItem("nowment:theme", JSON.stringify({ appearanceMode: "dark" }));
      document.addEventListener("DOMContentLoaded", () => { (window as unknown as Probe).__theme = document.documentElement.dataset.theme; });
    });
    const page = await context.newPage();
    const nonces: (string | undefined)[] = [];
    for (let load = 0; load < 2; load++) {
      await expectOwnScriptsOnly(await page.goto("/sign-in"), "/sign-in");
      expect(await page.evaluate(() => (window as unknown as Probe).__theme)).toBe("dark");
      const res = await page.goto("/sign-in?visit=1");
      nonces.push(nonceOf((await cspHeaders(res))[0] ?? ""));
      expect(await page.evaluate(() => (window as unknown as Probe).__theme)).toBe("dark");
    }
    expect(nonces[0]).toBeTruthy();
    expect(nonces[1]).toBeTruthy();
    expect(nonces[0]).not.toBe(nonces[1]);
  } finally {
    await context.close();
  }
});
