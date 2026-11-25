// Google Play listing images: five 1080x1920 phone screenshots and the 1024x500 feature graphic, written to
// store/google-play/. It runs the web app's production build with `next start` and answers every /api/* request
// with the made-up demo account below, so no database, no real account and no journal is ever read.
// Usage from the repository root: npm --prefix apps/web run build && node scripts/store-assets.mjs
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "apps/web");
const out = join(root, "store/google-play");
const PORT = 4319;
const ORIGIN = `http://127.0.0.1:${PORT}`;
// apps/web's @playwright/test brings playwright; its browsers come from `npx playwright install chromium`.
const { chromium } = createRequire(join(web, "package.json"))("playwright");

const pad = (n) => String(n).padStart(2, "0");
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const at = (offset, hour) => `${day(offset)}T${pad(hour)}:15:00.000Z`;
const today = day(0);

// Everything below is invented for the store listing; no real person or journal.
const todayText = `# A slow Sunday

Woke up late, made **proper coffee** and read on the balcony. The *light* was lovely.

## Things I want to remember
- the smell of rain on the street
- Mira laughing at her own joke
- [x] call Mum
- [ ] book the train for Friday

> Be where your feet are.

Tried the lentil soup recipe from the market stall. Needs more lemon next time. #cooking #gratitude`;

const types = [{ id: 1, name: "Idea" }, { id: 2, name: "Gratitude" }, { id: 3, name: "Note to self" }];
const thoughts = [
  { id: 11, typeId: 2, typeName: "Gratitude", title: "Small good things", content: "The bus driver who waited for me.\nWarm socks straight from the dryer.\nA long call with Jun.", createdAt: at(0, 8), updatedAt: at(0, 8) },
  { id: 12, typeId: 1, typeName: "Idea", title: "Weekend project", content: "Turn the spare shelf into a **herb garden**: basil, mint, thyme. Check which ones like the north window.", createdAt: at(-1, 18), updatedAt: at(-1, 18) },
  { id: 13, typeId: 3, typeName: "Note to self", title: null, content: "You don't have to finish the book to have enjoyed it.", createdAt: at(-3, 21), updatedAt: at(-3, 21) },
  { id: 14, typeId: 2, typeName: "Gratitude", title: "Sunday market", content: "Found the good bread again. #weekend", createdAt: at(-6, 10), updatedAt: at(-6, 10) },
];
const activity = Array.from({ length: 60 }, (_, i) => ({ date: day(i - 59), words: [0, 120, 340, 85, 410, 0, 260, 190][i % 8] })).filter((a) => a.words > 0).concat([{ date: today, words: 96 }]);
const wishlist = [
  { id: 21, title: "Run a 10k", notes: "Three runs a week.", category: "Health", progress: 60, startsOn: day(-40), endsOn: day(30), completedAt: null, droppedAt: null, createdAt: at(-40, 9), updatedAt: at(-2, 9), state: "active" },
  { id: 22, title: "Read twelve books this year", notes: "", category: "Reading", progress: 75, startsOn: day(-300), endsOn: day(60), completedAt: null, droppedAt: null, createdAt: at(-300, 9), updatedAt: at(-5, 9), state: "active" },
  { id: 23, title: "Learn to make bread", notes: "", category: "Cooking", progress: 100, startsOn: day(-90), endsOn: day(-10), completedAt: at(-12, 9), droppedAt: null, createdAt: at(-90, 9), updatedAt: at(-12, 9), state: "completed" },
];
const memoryItems = [
  { kind: "journal", date: day(-365), occurredOn: day(-365), excerpt: "First snow of the year. Walked to the bakery and back just to see the street go quiet.", wordCount: 212 },
  { kind: "thought", id: 31, occurredOn: day(-366), createdAt: at(-366, 19), title: "Keep", typeName: "Note to self", excerpt: "Write down the small things; they are the ones you forget." },
  { kind: "journal", date: day(-730), occurredOn: day(-730), excerpt: "Moved into the new flat. Boxes everywhere, but the kitchen gets the morning sun.", wordCount: 344 },
];
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

function answer(url) {
  const path = url.pathname;
  if (path === "/api/auth/me") return json({ id: "1", email: "alex@example.com", name: "Alex" });
  if (path === "/api/settings") return json({ appearanceMode: "light", accentColor: "green", birthDate: null });
  if (path === "/api/dashboard") return json({ month: { daysWritten: 19, wordsWritten: 4120, elapsedDays: Number(today.slice(8)), completionPercent: 76 }, streak: { count: 12, endsOn: today }, recentThoughts: thoughts.slice(0, 3), wishlist: { active: 2, completed: 1, dropped: 0 }, birthDate: null, activity });
  if (path === "/api/memories/on-this-day") return json({ items: memoryItems.slice(0, 2) });
  if (path === "/api/memories") return json({ items: memoryItems, nextCursor: null });
  if (path === "/api/wishlist") return json(wishlist);
  if (path === "/api/thought-types") return json(types);
  if (path === "/api/thoughts") return json(url.searchParams.has("from") ? [] : thoughts);
  if (path === "/api/journal/status") return json({ hasEntries: true });
  if (path.startsWith("/api/journal/month/")) return json(activity.map((a) => a.date).filter((d) => d.startsWith(path.slice(-7))).reverse());
  if (path.startsWith("/api/journal/versions/")) return json([]);
  if (path === `/api/journal/${today}`) return json({ date: today, content: todayText, createdAt: at(0, 7), updatedAt: at(0, 9) });
  if (path.startsWith("/api/journal/")) return json({ date: path.slice(-10), content: "", createdAt: null, updatedAt: null });
  if (path === "/api/reminder") return json({ time: "21:00", timeZone: "Europe/London", devices: 1, thisDevice: true, publicKey: "" });
  if (path === "/api/account/two-factor") return json({ enabled: true, recoveryCodesLeft: 10 });
  if (path === "/api/account/sessions") return json({ sessions: [
    { id: "3", label: "Chrome on Android", createdAt: at(-2, 8), lastSeenAt: at(0, 9), current: true },
    { id: "2", label: "Firefox on Windows", createdAt: at(-9, 18), lastSeenAt: at(-1, 20), current: false },
  ] });
  return json({ error: { code: "not_found", message: "Not found." } }, 404);
}

// top: the element scrolled to just under the sticky header, so the shot shows content rather than page chrome.
const SHOTS = [
  { name: "1-home", path: "/dashboard" },
  { name: "2-journal", path: `/journal/${today}`, read: true, top: ".editor-mode" },
  { name: "3-thoughts", path: "/thoughts", top: ".thought-list" },
  { name: "4-memories", path: "/memories" },
  { name: "5-account", path: "/account", top: ".account-two-factor" },
];

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${ORIGIN}/sign-in`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`next start did not answer on ${ORIGIN}`);
}

async function featureGraphic(browser) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  await page.goto(`${ORIGIN}/sign-in`);
  const icon = readFileSync(join(web, "app/icon.svg"), "utf8");
  // Reuse the app's loaded fonts and colour tokens; only the body is replaced.
  await page.evaluate((svg) => {
    document.documentElement.dataset.theme = "light";
    document.body.innerHTML = `<div style="width:1024px;height:500px;box-sizing:border-box;padding:0 88px;display:flex;align-items:center;gap:56px;background:var(--page);color:var(--text)">
      <div style="width:188px;height:188px;flex:none;border-radius:42px;overflow:hidden;box-shadow:0 24px 60px rgb(28 28 26 / .18)">${svg.replace("<svg ", '<svg style="display:block;width:188px;height:188px" ')}</div>
      <div><p style="margin:0;font:600 92px/1 var(--reading);letter-spacing:-.02em">Dearo</p>
      <p style="margin:18px 0 0;font:500 34px/1.25 var(--reading)">Dear diary, just for you.</p>
      <p style="margin:22px 0 0;font:500 22px/1.4 var(--ui);color:var(--text-muted)">A private daily journal: write, look back, keep it yours.</p></div></div>`;
  }, icon);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, "feature-graphic.png") });
  await page.close();
}

const server = spawn(process.execPath, [join(web, "node_modules/next/dist/bin/next"), "start", "-p", String(PORT), "-H", "127.0.0.1"], { cwd: web, stdio: "ignore" });
try {
  await waitForServer();
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    await featureGraphic(browser);
    // 360x640 CSS pixels at 3x is 1080x1920, Play's 9:16 phone size. The worker is blocked so every /api request reaches the route.
    const context = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, serviceWorkers: "block", colorScheme: "light", timezoneId: "Europe/London", locale: "en-GB" });
    await context.addCookies([{ name: "daybook_session", value: "store-screenshot", url: ORIGIN }]);
    await context.route("**/api/**", (route) => route.fulfill(answer(new URL(route.request().url()))));
    await context.addInitScript(() => { try { localStorage.setItem("daybook:theme", JSON.stringify({ appearanceMode: "light" })); } catch {} });
    const page = await context.newPage();
    for (const shot of SHOTS) {
      await page.goto(`${ORIGIN}${shot.path}`);
      await page.waitForLoadState("networkidle");
      if (shot.read) await page.getByRole("button", { name: "Read", exact: true }).click();
      if (shot.top) await page.evaluate((selector) => {
        const header = document.querySelector(".mobile-bar, header");
        const target = document.querySelector(selector);
        if (target) scrollTo(0, target.getBoundingClientRect().top + scrollY - (header?.getBoundingClientRect().height ?? 0) - 16);
      }, shot.top);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(out, `${shot.name}.png`) });
      console.log(`store/google-play/${shot.name}.png`);
    }
    console.log("store/google-play/feature-graphic.png");
  } finally {
    await browser.close();
  }
} finally {
  server.kill();
}
