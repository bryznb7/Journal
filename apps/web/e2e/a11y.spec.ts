import AxeBuilder from "@axe-core/playwright";
import { test as anonymous, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baselineRoute, PUBLIC_ROUTES, SIGNED_IN_ROUTES } from "./a11y-routes";
import backup from "./fixtures/daybook-backup.json";
import { expect, restoreBackup, test as signedIn } from "./journal";

type Counts = Record<string, number>;
type Baseline = Record<string, Counts>;

const BASELINE = join(__dirname, "a11y-baseline.json");
const WRITING = process.env.DAYBOOK_A11Y_WRITE_BASELINE === "1";
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const HEADINGS: Record<string, string | RegExp> = {
  "/": "A private daily journal, one page a day.",
  "/sign-in": "Welcome back",
  "/sign-up": "Create your Nowment",
  "/forgot-password": "Reset your password",
  "/reset-password": "Choose a new password",
  "/verify-email": "Confirm your email",
  "/privacy": "Privacy Policy",
  "/terms": "Terms of Service",
  "/help": "Help",
  "/delete-account": "Delete your Nowment account",
  "/no-such-page": "Page not found.",
  "/dashboard": "Home",
  "/journal": /^(Today, |Yesterday, )?(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \d{1,2} [A-Z][a-z]+$/,
  "/journal/2026-09-02": /^Wednesday 2 September/,
  "/thoughts": "Thoughts",
  "/thoughts/new": "Thoughts",
  "/thoughts/:id": "Thoughts",
  "/thoughts/999999999": "Thought not found.",
  "/wishlist": "Goals",
  "/memories": "Memories",
  "/week": "Your week",
  "/year/2026": "2026 in review",
  "/year/abc": "Page not found.",
  "/life": "Life in weeks",
  "/print?from=2026-09-01&to=2026-09-30": "Nowment journal",
  "/account": "Settings",
  "/settings": "Settings",
  "/settings#appearance": "Appearance",
  "/settings#reminder": "Daily reminder",
  "/settings#life": "Life in weeks",
  "/settings#backup": "Backup and restore",
  "/settings#import": "Import",
  "/settings#markdown": "Download as text",
  "/settings#print": "Print or save as PDF",
  "/settings#security": "Security",
  "/settings#devices": "Signed-in devices"
};

const REDIRECTS: Record<string, RegExp> = {
  "/journal": /^\/journal\/\d{4}-\d{2}-\d{2}$/,
  "/account": /^\/settings$/
};

const readBaseline = (): Baseline => {
  try {
    return JSON.parse(readFileSync(BASELINE, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
};

const sorted = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));

function record(key: string, counts: Counts) {
  const baseline = readBaseline();
  if (Object.keys(counts).length) baseline[key] = sorted(counts);
  else delete baseline[key];
  writeFileSync(BASELINE, `${JSON.stringify(sorted(baseline), null, 2)}\n`);
}

async function scan(page: Page, route: string, project: string, url = route) {
  if (WRITING && process.env.CI) throw new Error("DAYBOOK_A11Y_WRITE_BASELINE cannot be used in CI");
  await page.goto(url);
  await expect(page.getByRole("heading", { name: HEADINGS[route], exact: true }).first()).toBeAttached();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/^(Loading|Opening)\b.*…$/)).toHaveCount(0);
  const { pathname } = new URL(page.url());
  if (REDIRECTS[route]) expect(pathname).toMatch(REDIRECTS[route]);
  else expect(pathname).toBe(new URL(url, page.url()).pathname);
  if (route === "/thoughts/:id") await expect(page.getByRole("textbox", { name: "Title (optional)" })).toHaveValue(new RegExp(`^(${backup.thoughts.map((thought) => thought.title).join("|")})$`));
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));

  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const key = `${project} ${baselineRoute(route)}`;
  const counts: Counts = Object.fromEntries(violations.map((violation) => [violation.id, violation.nodes.length]));
  if (WRITING) {
    record(key, counts);
    throw new Error("baseline written; rerun without DAYBOOK_A11Y_WRITE_BASELINE to compare");
  }

  const expected = readBaseline()[key] ?? {};
  const failures = violations
    .filter((violation) => violation.nodes.length > (expected[violation.id] ?? 0))
    .map((violation) => [
      `${violation.id}: ${violation.nodes.length} nodes, baseline ${expected[violation.id] ?? 0}. ${violation.help}`,
      ...violation.nodes.slice(0, 3).map((node) => `  ${node.target.join(" ")}`)
    ].join("\n"));
  for (const [rule, count] of Object.entries(expected)) {
    if ((counts[rule] ?? 0) < count) failures.push(`${rule}: lower the baseline to ${counts[rule] ?? 0}`);
  }
  expect(failures.join("\n"), `axe on ${key}`).toBe("");
}

anonymous.describe("signed out", () => {
  anonymous.use({ storageState: { cookies: [], origins: [] } });
  anonymous.beforeEach(({ context }) => context.addInitScript(() => {
    if (window.PublicKeyCredential) Object.defineProperty(PublicKeyCredential, "isConditionalMediationAvailable", { value: async () => false });
  }));
  for (const route of PUBLIC_ROUTES) {
    anonymous(`axe ${route}`, async ({ page }, testInfo) => scan(page, route, testInfo.project.name));
  }
});

signedIn.describe("signed in", () => {
  let thoughtPath = "";
  signedIn.beforeAll(async ({ playwright, baseURL }) => {
    const request = await playwright.request.newContext({ baseURL, storageState: process.env.DAYBOOK_E2E_STORAGE_STATE });
    try {
      await restoreBackup(request, { ...backup, settings: { ...backup.settings, appearanceMode: "light" } });
      const [thought] = await (await request.get("/api/thoughts")).json();
      thoughtPath = `/thoughts/${thought.id}`;
    } finally {
      await request.dispose();
    }
  });
  for (const route of SIGNED_IN_ROUTES) {
    signedIn(`axe ${route}`, async ({ page }, testInfo) => scan(page, route, testInfo.project.name, route === "/thoughts/:id" ? thoughtPath : route));
  }
});
