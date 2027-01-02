import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baselineKey, PUBLIC_ROUTES, SCHEMES, SIGNED_IN_ROUTES, SURFACES, surfacesFor, type SurfaceName } from "./a11y-routes";
import { test as anonymous } from "./browser";
import backup from "./fixtures/nowment-backup.json";
import { expect, restoreBackup, saveDay, test as signedIn } from "./journal";
import { oneOf } from "./today";

type Counts = Record<string, number>;
type Baseline = Record<string, Counts>;

const BASELINE = join(__dirname, "a11y-baseline.json");
const WRITING = process.env.NOWMENT_A11Y_WRITE_BASELINE === "1";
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
  "/journal/2026-09-05": /^Saturday 5 September/,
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
  "/settings#profile": "Profile",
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

async function openPage(page: Page, route: string, url = route) {
  if (WRITING && process.env.CI) throw new Error("NOWMENT_A11Y_WRITE_BASELINE cannot be used in CI");
  await page.goto(url);
  await expect(page.getByRole("heading", { name: HEADINGS[route], exact: true }).first()).toBeAttached();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/^(Loading|Opening)\b.*…$/)).toHaveCount(0);
  const { pathname } = new URL(page.url());
  if (REDIRECTS[route]) expect(pathname).toMatch(REDIRECTS[route]);
  else expect(pathname).toBe(new URL(url, page.url()).pathname);
  if (route === "/thoughts/:id") await expect(page.getByRole("textbox", { name: "Title (optional)" })).toHaveValue(oneOf(backup.thoughts.map((thought) => thought.title)));
}

async function scan(page: Page, project: string, route: string, surface?: { name: SurfaceName; shown: Locator }) {
  const failures: string[] = [];
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
    if (surface) await expect(surface.shown).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));

    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const key = baselineKey(project, scheme, route, surface?.name);
    const counts: Counts = Object.fromEntries(violations.map((violation) => [violation.id, violation.nodes.length]));
    if (WRITING) {
      record(key, counts);
      continue;
    }

    const expected = readBaseline()[key] ?? {};
    failures.push(...violations
      .filter((violation) => violation.nodes.length > (expected[violation.id] ?? 0))
      .map((violation) => [
        `${key}: ${violation.id}: ${violation.nodes.length} nodes, baseline ${expected[violation.id] ?? 0}. ${violation.help}`,
        ...violation.nodes.slice(0, 3).map((node) => `  ${node.target.join(" ")}`)
      ].join("\n")));
    for (const [rule, count] of Object.entries(expected)) {
      if ((counts[rule] ?? 0) < count) failures.push(`${key}: ${rule}: lower the baseline to ${counts[rule] ?? 0}`);
    }
  }
  if (WRITING) throw new Error("baseline written; rerun without NOWMENT_A11Y_WRITE_BASELINE to compare");
  expect(failures.join("\n"), "axe").toBe("");
}

const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole("button", { name, exact: true });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const search = async (page: Page, query: string) => {
  await button(page, "Search your journal").click();
  await page.getByRole("combobox", { name: "Search your journal" }).fill(query);
  return dialog(page, "Search");
};
const disclosure = async (page: Page, label: string) => {
  await page.locator("summary", { hasText: label }).click();
  return page.locator("details[open]", { hasText: label });
};
const openVersions = async (page: Page) => {
  await button(page, "History").click();
  await expect(dialog(page, "Version history").locator("pre")).toBeVisible();
  return dialog(page, "Version history");
};
const openTypes = async (page: Page) => {
  await button(page, "Manage types").click();
  return dialog(page, "Thought types");
};
const openPlaceForm = async (page: Page) => {
  await button(page, "Add place").click();
  return page.getByLabel("Place name (optional with your location)");
};
const openGoalActions = async (page: Page) => {
  await button(page, `Actions for ${GOAL}`).click();
  return button(page, `Edit ${GOAL}`);
};
const editGoal = async (page: Page) => {
  await (await openGoalActions(page)).click();
  return dialog(page, "Edit goal");
};

const GOAL = backup.wishlistItems[0].title;
const OPEN: Record<SurfaceName, (page: Page) => Promise<Locator>> = {
  "account menu": async (page) => {
    await button(page, /^Account menu for /).click();
    return page.getByRole("region", { name: "Account", exact: true });
  },
  "search results": async (page) => (await search(page, "Synthetic")).getByRole("option").first(),
  "search without a match": async (page) => (await search(page, "zzzz")).getByText("No matches for “zzzz”."),
  "journal formatting": (page) => disclosure(page, "Formatting"),
  "date chooser": (page) => disclosure(page, "Choose a date"),
  month: (page) => disclosure(page, "Month"),
  "this day": (page) => disclosure(page, "This day"),
  "journal read view": async (page) => {
    await button(page, "Read").click();
    return page.getByRole("main").getByRole("paragraph").filter({ hasText: backup.dailyEntries[0].content });
  },
  "journal place form": async (page) => {
    if (signedIn.info().project.name === "mobile") await disclosure(page, "This day");
    return openPlaceForm(page);
  },
  "version history": openVersions,
  "earlier versions": async (page) => (await disclosure(page, "Version history")).getByRole("button", { name: /^Preview the version from / }).first(),
  "delete history confirmation": async (page) => {
    await button(await openVersions(page), "Delete history for this day").click();
    return dialog(page, "Delete earlier versions?");
  },
  "thought filters": async (page) => {
    await button(page, "Filters").click();
    return page.getByRole("group", { name: "Type", exact: true });
  },
  "thought types": openTypes,
  "delete type confirmation": async (page) => {
    await button(await openTypes(page), "Delete").first().click();
    return dialog(page, "Delete this type?");
  },
  "thought type menu": async (page) => {
    await button(page, /^Type: /).click();
    return page.getByRole("group", { name: "Thought type", exact: true });
  },
  "thought menu": async (page) => {
    await button(page, "More").click();
    return button(page, "Delete thought");
  },
  "thought formatting": async (page) => {
    await button(page, "Formatting").click();
    return page.getByRole("region", { name: "Formatting help" });
  },
  "thought media menu": async (page) => {
    await button(page, "Add photo or audio").click();
    return button(page, "Record audio");
  },
  "thought place form": openPlaceForm,
  "new goal": async (page) => {
    await button(page, "Add a goal").click();
    return dialog(page, "New goal");
  },
  "goal actions": openGoalActions,
  "edit goal": editGoal,
  "delete goal confirmation": async (page) => {
    await button(await editGoal(page), /^Delete/).click();
    return dialog(page, "Delete this goal?");
  },
  "weeks by year": async (page) => (await disclosure(page, "Weeks written by year")).getByRole("table"),
  "restore confirmation": async (page) => {
    await page.getByLabel("Restore backup file").setInputFiles({ name: "synthetic.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
    await button(page, "Restore backup").click();
    return dialog(page, "Replace everything with this backup?");
  },
  "change email": async (page) => {
    await button(page, "Change email").click();
    return page.getByLabel("New email");
  },
  "delete account": async (page) => {
    await button(page, "Delete account").click();
    return page.locator("#account-delete");
  },
  "change password": async (page) => {
    await button(page, "Change password").click();
    return page.locator("#account-password");
  },
  "new recovery key": async (page) => {
    await button(page, "Make a new key").click();
    return page.locator("#account-recovery");
  },
  "turn on two-factor": async (page) => {
    await button(page, "Turn on two-factor").click();
    return page.locator("#two-factor-password");
  },
  "add a passkey": async (page) => {
    await button(page, "Add a passkey").click();
    return page.locator("#passkey-password");
  }
};

anonymous.describe.configure({ mode: "parallel" });
anonymous.use({ trace: "off" });
signedIn.use({ trace: "off" });

anonymous.describe("signed out", () => {
  anonymous.use({ storageState: { cookies: [], origins: [] } });
  for (const route of PUBLIC_ROUTES) {
    anonymous(`axe ${route}`, async ({ page }, { project }) => {
      await openPage(page, route);
      await scan(page, project.name, route);
    });
  }
});

signedIn.describe("signed in", () => {
  let thoughtPath = "";
  const urlOf = (route: string) => (route === "/thoughts/:id" ? thoughtPath : route);
  signedIn.beforeAll(async ({ playwright, baseURL }) => {
    const request = await playwright.request.newContext({ baseURL, storageState: process.env.NOWMENT_E2E_STORAGE_STATE });
    try {
      await restoreBackup(request, { ...backup, settings: { ...backup.settings, appearanceMode: "system" } });
      for (const text of ["Synthetic first version", "Synthetic second version"]) {
        const saved = await saveDay(request, "2026-09-05", text);
        expect(saved.ok(), `Version save failed with HTTP ${saved.status()}`).toBeTruthy();
      }
      const [thought] = await (await request.get("/api/thoughts")).json();
      thoughtPath = `/thoughts/${thought.id}`;
    } finally {
      await request.dispose();
    }
  });
  for (const route of SIGNED_IN_ROUTES) {
    signedIn(`axe ${route}`, async ({ page }, { project }) => {
      await openPage(page, route, urlOf(route));
      await scan(page, project.name, route);
    });
  }
  for (const surface of SURFACES) {
    signedIn(`axe ${surface.route} with ${surface.name} open`, async ({ page }, { project }) => {
      signedIn.skip(!surfacesFor(project.name).includes(surface), `not shown on ${project.name}`);
      await openPage(page, surface.route, urlOf(surface.route));
      await scan(page, project.name, surface.route, { name: surface.name, shown: await OPEN[surface.name](page) });
    });
  }
});
