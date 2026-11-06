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
  assert.deepEqual(doc.metas.map((meta) => meta.content), ["#171716"]);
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

const COPY = [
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
  "Days written", "Words this month", "Current streak", "Active goals", "A year of pages", "Words per day",
  "Your data stays yours.", "Export everything you’ve written to a backup file, and restore it later. Restoring replaces what’s there.", "Delete your account with your current password, and everything you wrote goes with it.",
  "Start your Daybook.", "We’ll email you a link to confirm your address.",
  "Your journal, thoughts, and plans are here when you are.",
  "Page not found.", "Page not found – Daybook", "Nothing here", "This page doesn’t exist or has moved.", "Back to home", "Go to dashboard",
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

test("not-found uses the public shell and the cookie hint", () => {
  const src = readFileSync(new URL("../app/not-found.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("use client") && !src.includes("redirect("));
  for (const s of ["import { AuthPage }", '.has("daybook_session")', 'href="/dashboard"', 'href="/"', "<title>Page not found – Daybook</title>"]) assert.ok(src.includes(s), s);
});

test("sign-up success replaces the form", () => {
  const src = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  for (const s of ['setPassword("")', "setSentTo(", 'role="status" className="auth-notice"', "It lasts 24 hours."]) assert.ok(src.includes(s), s);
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
