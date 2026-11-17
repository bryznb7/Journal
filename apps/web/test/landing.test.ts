import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { savePublicTheme } from "../lib/theme";

function stubBrowser(t: test.TestContext, setItem: (key: string, value: string) => void) {
  const g = globalThis as Record<string, unknown>;
  const names = ["document", "localStorage"];
  const saved = names.map((n) => Object.getOwnPropertyDescriptor(globalThis, n));
  const metas: { content?: string }[] = [];
  const document = {
    documentElement: { dataset: {} as Record<string, string> },
    metas,
    getElementById: () => null,
    createElement: () => ({ setAttribute() {} }) as { content?: string; setAttribute(): void },
    head: { prepend: (meta: { content?: string }) => { metas.push(meta); } }
  };
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define("document", document);
  define("localStorage", { setItem });
  t.after(() =>
    names.forEach((n, i) => {
      if (saved[i]) Object.defineProperty(globalThis, n, saved[i]!);
      else delete g[n];
    }),
  );
  return document;
}

test("savePublicTheme sets the theme and stores only the appearance mode", (t) => {
  const store: Record<string, string> = {};
  const doc = stubBrowser(t, (k, v) => {
    store[k] = v;
  });
  savePublicTheme("dark");
  assert.equal(doc.documentElement.dataset.theme, "dark");
  assert.deepEqual(doc.metas.map((meta) => meta.content), ["#161616"]);
  assert.deepEqual(store, { "daybook:theme": '{"appearanceMode":"dark"}' });
});

test("savePublicTheme survives blocked storage", (t) => {
  const doc = stubBrowser(t, () => {
    throw new Error("blocked");
  });
  assert.doesNotThrow(() => savePublicTheme("light"));
  assert.equal(doc.documentElement.dataset.theme, "light");
});

test("theme toggle is a labelled radiogroup that only writes local storage", () => {
  const src = readFileSync(new URL("../features/landing/theme-toggle.tsx", import.meta.url), "utf8");
  for (const s of ['"use client"', 'role="radiogroup"', 'aria-label="Appearance"', 'role="radio"', "aria-checked", "savePublicTheme"]) {
    assert.ok(src.includes(s), s);
  }
  assert.ok(!src.includes("fetch(") && !src.includes("/api/"));
});

const mockups = () => readFileSync(new URL("../features/landing/mockups.tsx", import.meta.url), "utf8");

test("mockups are aria-hidden, static and deterministic", () => {
  const src = mockups();
  assert.ok(src.includes('aria-hidden="true"'));
  for (const bad of ["<a ", "<a>", "<button", "<input", "<select", "<textarea", "tabIndex", "Date.now", "new Date("]) {
    assert.ok(!src.includes(bad), `mockups.tsx must not include ${bad}`);
  }
});

test("mockup data lives only in SAMPLE_ constants", () => {
  const names = [...mockups().matchAll(/^(?:export )?const (\w+)/gm)].map((m) => m[1]);
  assert.ok(names.includes("SAMPLE_ACTIVITY"));
  for (const name of names) assert.match(name, /^(?:SAMPLE_|[A-Z][a-z0-9])/, `${name} is neither SAMPLE_ nor PascalCase`);
});

const authFiles = [
  ["features/account/auth-page.tsx", ""],
  ["features/landing/public-shell.tsx", ""],
  ["app/sign-in/[[...sign-in]]/page.tsx", "Sign in – Daybook"],
  ["app/sign-up/[[...sign-up]]/page.tsx", "Create account – Daybook"],
  ["app/forgot-password/page.tsx", "Reset password – Daybook"],
  ["app/reset-password/page.tsx", "Choose a new password – Daybook"],
  ["app/verify-email/page.tsx", "Confirm your email – Daybook"],
  ["app/privacy/page.tsx", "Privacy Policy – ${PRODUCT_NAME}"],
  ["app/terms/page.tsx", "Terms of Service – ${PRODUCT_NAME}"],
];

test("auth pages never read the cookie and each sets its title", () => {
  for (const [file, title] of authFiles) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.ok(!src.includes("cookies") && !src.includes("redirect("), file);
    if (title) assert.ok(src.includes("export const metadata") && src.includes(title), file);
  }
});

test("old auth layout rules are gone", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  for (const s of [".auth-page", ".auth-intro", ".auth-brand"]) assert.ok(!css.includes(s), s);
});

test("phones hide the mockup month labels", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /@media \(max-width: 480px\)\s*\{[^@]*\.landing-mock \.heat-months\s*\{\s*display:\s*none/);
});

const PAGE_COPY = [
  "Daybook", "Sign in", "Create account", "A private daily journal.", "©",
  "Light", "Dark", "Auto",
  "Write a better tomorrow.",
  "A private daily journal that remembers your past years, keeps your thoughts in order and tracks what you want next.",
  "One page a day, saved as you type.", "Today’s prompt", "words", "Saved",
  "Thoughts", "Capture.", "Capture ideas and sort them by types you define.", "Jot a thought down when it arrives. Make your own types, then filter by them later.",
  "Wishlist", "Plan.", "Keep the things you want, and tick them off when they’re done.", "List what you want to do or have, track your progress, and check items off as you finish them.",
  "Memories", "Remember.", "See what you wrote on this day in past years.", "Each day, Daybook gathers what you wrote on the same date in earlier years into one timeline.",
  "Home", "Look back.", "See your whole year at a glance.", "A heatmap of the days you wrote, bars for how much you wrote, and your current streak.",
  "One year ago", "2 years ago",
  "Days written", "Writing streak", "Words, last 14 days", "Typical entry", "Entries this year", "Goals in progress", "A year of pages", "Words per day",
  "Tuesday, November 3", "Good evening, Sam", "You wrote on 5 of the last 7 days, 1,240 words in all, and your longest entry was on Sunday.", "Keep writing",
  "Up 18% on the week before", "You write most on Sundays", "Every one is a page you can reread", "This month · 100%",
  "On track", "Behind", "Completed",
  "Your data stays yours.", "Export everything you’ve written to a backup file, and restore it later. Restoring replaces what’s there.", "Delete your account with your current password, and everything you wrote goes with it.",
  "Start your Daybook.", "We’ll email you a link to confirm your address.",
  "Your journal, thoughts, and plans are here when you are.",
  "Page not found.", "Page not found – Daybook", "Nothing here", "This page doesn’t exist or has moved.", "Back to home", "Go to dashboard",
];

// Legal pages: every sentence is a piece of JSX text, kept on one line in the source.
const LEGAL_COPY = [
  "Privacy", "Terms", "Privacy Policy", "Terms of Service", "Last updated 7 November 2026", "Contact",
  "Questions or requests about your data or these terms go to", "Contact details have not been set up for this installation yet.",
  "This service is run by an individual, not a company. This page explains what", "stores about you and who else can see it.",
  "What we collect", "Your email address and display name.", "Your password, stored only as an Argon2 hash.",
  "Your journal entries, thoughts, the thought types you create and your wishlist items.",
  "Up to 20 earlier versions of each journal day. They have no expiry: they stay until newer versions replace them, you delete that day’s history, the day is restored from a backup, or the account is deleted.",
  "Your settings, including your appearance choice and, if you set them, your birth date, reminder time and time zone.",
  "For reminders, a push address for each device you turn them on for.", "Sign-in sessions, stored only as a hash and lasting 30 days.",
  "A new email address you asked for, kept until you confirm it or the link expires.",
  "Why we collect it", "We use it to run your account and show your own writing back to you. Nothing is sold or used for advertising.",
  "Where it is stored", "Your data is kept in a PostgreSQL database run by the operator of this service, the individual who runs it.",
  "It is not end-to-end encrypted, so the operator, with access to the server, could technically read your entries.",
  "Operator backups may keep deleted data until they are replaced.",
  "Cookies and local storage", "sets one cookie, a session cookie that keeps you signed in. It is HttpOnly, so page scripts cannot read it, and it is Secure when the site is served over HTTPS.",
  "Your browser also keeps your appearance choice, sidebar and prompt preferences, and unsent drafts on this device, in local storage.",
  "There are no analytics, advertising or tracking scripts, and no third-party fonts or embeds.",
  "Who else sees it", "The operator’s email provider delivers verification, reset and email-change messages, so it handles your address and those messages.",
  "Your browser’s push service, run by Google, Mozilla, Apple or Microsoft depending on your browser, learns that a reminder was sent to a device identifier on a given day. It never receives what you wrote.",
  "To slow password guessing, the server keeps your IP address and the email typed into sign-in and recovery forms in memory for up to 15 minutes. They are not saved.",
  "Your choices", "Export a JSON backup or Markdown. Exports do not include version history.", "Delete the version history of a journal day.", "Restore a backup.", "Change your name, email or password.", "Turn off reminders.",
  "Delete your account with your current password, which deletes your data.",
  "Security", "Passwords and sign-in tokens are stored only as hashes. Email links work once and expire. Traffic is encrypted with HTTPS when the operator sets it up.",
  "Children", "This service is not intended for children. If a child has made an account, use the contact below and it will be removed.",
  "Changes to this policy", "When this policy changes, the date above changes. Significant changes are shown here.",
  "Using the service", "is a free personal journal run by an individual. By using it you agree to these terms.",
  "How your data is handled is explained in the",
  "Your account", "Give an accurate email address and keep your password safe. You are responsible for what happens on your account.",
  "Your content", "You own what you write. The operator only stores and processes it to run the service.",
  "Acceptable use", "Do not use the service for illegal content.", "Do not attack or overload the service.", "Do not try to access anyone else’s account.",
  "Availability and changes", "The service may change or stop. Export your data regularly so you always have your own copy.",
  "No warranty", "The service is provided as is. As far as the law allows, the operator’s liability for any loss from using it is limited.",
  "Ending your account", "You can delete your account at any time. The operator may close accounts that break these terms.",
  "Changes to these terms", "When these terms change, the date above changes.",
];

// Each {…} expression is replaced by a line break so text on either side stays a separate piece.
// Between components the regex also catches code (`=> {`, `);`), so pieces holding code characters are not text.
function jsxText(src: string) {
  return [...src.matchAll(/>([^<>]*)</g)].flatMap(([, text]) => {
    let t = text;
    for (let prev = ""; prev !== t; ) { prev = t; t = t.replace(/\{[^{}]*\}/g, "\n"); }
    return t.split("\n").map((p) => p.trim()).filter((p) => /\p{L}/u.test(p) && !/[(){};=]/.test(p));
  });
}

test("public copy comes only from the Copy claims table", () => {
  const files = ["landing-page", "public-shell", "mockups", "theme-toggle"].map((f) => readFileSync(new URL(`../features/landing/${f}.tsx`, import.meta.url), "utf8"));
  files.push(readFileSync(new URL("../features/account/auth-page.tsx", import.meta.url), "utf8"));
  files.push(readFileSync(new URL("../app/not-found.tsx", import.meta.url), "utf8"));
  for (const f of ["features/legal/legal-page.tsx", "app/privacy/page.tsx", "app/terms/page.tsx"]) files.push(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
  const COPY = [...PAGE_COPY, ...LEGAL_COPY];
  const all = files.join("\n");
  for (const src of files) {
    assert.ok(!src.includes("&apos;") && !src.includes("&rsquo;"));
    for (const piece of jsxText(src)) {
      assert.ok(COPY.some((c) => c.includes(piece)), `unlisted text: ${piece}`);
      assert.ok(!piece.includes("'"), `straight apostrophe: ${piece}`);
    }
  }
  for (const c of COPY) assert.ok(all.includes(c), `missing: ${c}`);
});

test("auth forms have exactly one primary submit each", () => {
  const all = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  const forms = all.split(/^export (?:async )?function /m).slice(1).filter((f) => f.includes('className="daybook-auth-form"'));
  assert.equal(forms.length, 5);
  for (const form of forms) {
    // The verify page has two forms (password, then resend) that never show together.
    const expected = form.startsWith("VerifyEmailForm") ? 2 : 1;
    const primaries = [...form.matchAll(/<button[^>]*className="primary"[^>]*>/g)].map((m) => m[0]);
    assert.equal(primaries.length, expected, form.slice(0, 30));
    for (const primary of primaries) assert.ok(primary.includes('type="submit"'), form.slice(0, 30));
    assert.equal((form.match(/className="primary"/g) ?? []).length, expected, form.slice(0, 30));
  }
});

test("landing previews carry no section class and use the status pill", () => {
  const src = mockups();
  assert.ok(!/s-[a-z]+/.test(src) && !src.includes("PROTOTYPE") && !src.includes("dx-pill"));
  assert.ok(src.includes("StatusPill"));
});

test("not-found uses the public shell and the cookie hint", () => {
  const src = readFileSync(new URL("../app/not-found.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("use client") && !src.includes("redirect("));
  for (const s of ["import { AuthPage }", '.has("daybook_session")', 'href="/dashboard"', 'href="/"', "<title>Page not found – Daybook</title>"]) assert.ok(src.includes(s), s);
});

test("sign-up success replaces the form", () => {
  const src = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  for (const s of ['setPassword("")', "setSentTo(", 'role="status" className="auth-notice"', "It lasts 24 hours.", "Open it and enter your password to finish."]) assert.ok(src.includes(s), s);
  assert.ok(!src.includes("Open it, then sign in."));
});

test("verify-email asks for the sign-up password before verifying", () => {
  const all = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  const start = all.indexOf("export function VerifyEmailForm");
  const src = all.slice(start, all.indexOf("export function", start + 1));
  for (const s of ["Enter the password you chose when you signed up.", 'autoComplete="current-password"', "Verify and sign in", 'purpose: "verify", password', 'location.assign("/dashboard")']) assert.ok(src.includes(s), s);
});

test("verify-email offers resend only for invalid links", () => {
  const all = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  const start = all.indexOf("export function VerifyEmailForm");
  const src = all.slice(start, all.indexOf("export function", start + 1));
  for (const s of ["/api/auth/resend-verification", '"invalid_token"', 'purpose !== "email"', "If that address is waiting for verification, a new link is on its way. It lasts 24 hours."]) assert.ok(src.includes(s), s);
});

test("landing page links to sign-in once and to sign-up twice: the hero and the card beside the data strip", () => {
  const src = readFileSync(new URL("../features/landing/landing-page.tsx", import.meta.url), "utf8");
  const count = (href: string) => src.split(`href="${href}"`).length - 1;
  assert.equal(count("/sign-in"), 1);
  assert.equal(count("/sign-up"), 2);
  assert.ok(!src.includes("landing-final"));
});

test("root route branches on the session cookie hint", () => {
  const src = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes('"use client"') && !src.includes("redirect("));
  assert.match(src, /import \{[^}]*\bcookies\b[^}]*\} from "next\/headers"/);
  for (const s of ['.has("daybook_session")', 'fallback="/dashboard"', "fallback={null}", "opening-status"]) {
    assert.ok(src.includes(s), s);
  }
  const auth = readFileSync(new URL("../../api/internal/auth/auth.go", import.meta.url), "utf8");
  assert.equal(auth.match(/const sessionCookie = "([^"]+)"/)?.[1], "daybook_session");
});

test("legacy hash redirect uses only its fallback", () => {
  const src = readFileSync(new URL("../features/landing/legacy-hash-redirect.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("mapLegacyHash(location.hash) ?? fallback"));
  assert.ok(!src.includes('"/dashboard"'));
  assert.match(src, /if \(to\) router\.replace\(to\)/);
  assert.equal(src.split("router.replace").length - 1, 1);
});

test("codebase doc describes the public pages", () => {
  const doc = readFileSync(new URL("../../../docs/CODEBASE.md", import.meta.url), "utf8");
  assert.ok(!doc.includes("there is no separate public landing page"));
  for (const s of ["features/landing", "daybook:theme", "SMTP_", "password reset"]) assert.ok(doc.includes(s), s);
});
