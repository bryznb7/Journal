import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HelpText } from "../features/help/help-text";
import { CONTACT_FALLBACK } from "../features/legal/legal-page";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const root = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const render = (email: string | null) => renderToStaticMarkup(createElement(HelpText, { email })).replaceAll("<!-- -->", "");
const IDS = ["invitation", "email", "password", "two-factor", "export", "delete", "feedback"];
const stated = JSON.parse(root("apps/api/internal/auth/testdata/stated-limits.json"));
const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

test("AC-25 help page is a server page", () => {
  const page = read("app/help/page.tsx");
  assert.ok(!page.includes('"use client"'));
  assert.ok(page.includes("await connection()"));
  assert.ok(page.includes("contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)"));
  const html = render(null);
  for (const id of IDS) {
    assert.ok(html.includes(`<section aria-labelledby="${id}"`), `section ${id}`);
    assert.ok(html.includes(`id="${id}"`), `id ${id}`);
  }
  assert.ok(html.includes(CONTACT_FALLBACK));
  assert.ok(!html.includes("mailto:"));
  assert.ok(render("help@example.com").includes('href="mailto:help@example.com"'));
});

test("AC-26 help answers", () => {
  const html = render(null);
  for (const s of ["Resend verification email button appears", "Send a new link", "Typed the wrong address? Sign up again with the right one", "Resend does not reissue email-change links. Change the email again instead.",
    "The reply is the same whether or not an account exists.", "The verify page asks for the sign-up password.",
    "Only verified accounts get a link, and it lasts 1 hour.", "Your account is deleted straight away and for good, and unsent drafts on this device are cleared.", "wait 15 minutes",
    "not Forgot password", "already has an account", 'href="/forgot-password"', "12 characters", "signs you out on every device",
    "turns off reminders", "also removes your passkeys", "Download a backup gives", "Backups made before the app was renamed still restore.", "replaces everything", "version history", "cannot be restored", "Download a backup first", "Print or save as PDF lays out the days you choose for paper.",
    'href="#export"', "Delete account", "current password", "other devices"]) assert.ok(html.includes(s), s);
});

test("AC-23 help numbers come from the code", () => {
  const html = render(null);
  for (const s of [`Verification and email-change links last ${count(stated.emailLinkHours, "hour")}`, `reset links last ${count(stated.resetLinkHours, "hour")}`,
    `Only verified accounts get a link, and it lasts ${count(stated.resetLinkHours, "hour")}.`, `wait ${count(stated.limitMinutes, "minute")} and try again`,
    `once they are ${count(stated.unverifiedDays, "day")} old`]) assert.ok(html.includes(s), s);
});

test("AC-27 export list matches backup.Parse", () => {
  const labels: Record<string, string> = { dailyEntries: "entries", thoughtTypes: "thought types", thoughts: "thoughts", wishlistItems: "goals", settings: "settings" };
  const src = root("apps/api/internal/backup/backup.go");
  const base = src.match(/topKeys := \[\]string\{([^}]*)\}/)?.[1].match(/"(\w+)"/g)?.map((k) => k.slice(1, -1)) ?? [];
  const added = [...src.matchAll(/append\(topKeys, "(\w+)"\)/g)].map((m) => m[1]);
  const keys = [...base, ...added].filter((k) => k !== "schemaVersion" && k !== "exportedAt").sort();
  assert.deepEqual(keys, Object.keys(labels).sort());
  const html = render(null);
  const section = html.slice(html.indexOf('<section aria-labelledby="export"'), html.indexOf("</section>", html.indexOf('<section aria-labelledby="export"')));
  for (const label of Object.values(labels)) assert.ok(section.includes(label), label);
});

test("AC-28 help is linked", () => {
  const shell = read("features/landing/public-shell.tsx");
  for (const href of ["/help", "/privacy", "/terms"]) assert.ok(shell.includes(`href="${href}"`), href);
  assert.ok(read("components/app-shell.tsx").includes('href="/help"'));
});

test("help renders one lede right after the h1", () => {
  const html = render(null);
  assert.equal((html.match(/class="lede"/g) ?? []).length, 1);
  assert.match(html, /<\/h1><p class="lede">Answers about invitations/);
});

test("the legal leaf wraps unbreakable tokens so 360px never scrolls sideways", () => {
  const css = read("features/legal/legal-page.module.css");
  const rule = /^\.leaf\s*\{([^}]*)\}/m.exec(css);
  assert.ok(rule, ".leaf rule exists");
  assert.match(rule[1], /overflow-wrap:\s*anywhere/);
});

test("help explains invitations and how to ask for one", () => {
  const section = (html: string) => html.slice(html.indexOf('<section aria-labelledby="invitation"'), html.indexOf("</section>", html.indexOf('<section aria-labelledby="invitation"')));
  const none = section(render(null).replaceAll("&#x27;", "'"));
  assert.ok(render(null).indexOf('aria-labelledby="invitation"') < render(null).indexOf('aria-labelledby="email"'), "first section");
  assert.ok(none.includes('<h2 id="invitation">Ask for an invitation</h2>'));
  assert.ok(none.includes("add your exact email address to its list"));
  assert.ok(none.includes("ask the person who runs this Nowment to add your email address"));
  assert.ok(!none.includes("mailto:"));
  const withEmail = section(render("help@example.com"));
  assert.ok(withEmail.includes('href="mailto:help@example.com?subject=Invitation%20to%20Nowment"'));
  assert.ok(!withEmail.includes("ask the person who runs this"));
});

test("AC-25 help has no Contact section and states the storage limit", () => {
  const { maxUserStorageMiB } = JSON.parse(root("apps/api/internal/postgres/testdata/storage-cap.json"));
  assert.ok(Number.isInteger(maxUserStorageMiB) && maxUserStorageMiB > 0);
  const sentence = `Each account holds up to ${maxUserStorageMiB} MiB of writing, and version history counts toward it. If Nowment says your storage is full, delete or shorten something, or open a day's version history and choose Delete history for this day.`;
  for (const html of [render(null), render("help@example.com")].map((h) => h.replaceAll("&#x27;", "'"))) {
    assert.ok(!html.includes('id="contact"'));
    assert.ok(!html.includes(">Contact</h2>"));
    const start = html.indexOf('<section aria-labelledby="export"');
    const section = html.slice(start, html.indexOf("</section>", start));
    assert.ok(section.includes(`<p>${sentence}</p>`), "storage sentence");
    assert.equal(section.lastIndexOf("<p>"), section.indexOf(`<p>${sentence}`), "last paragraph");
  }
});

test("AC-35 help states when unverified accounts go", () => {
  assert.ok(render(null).includes("Never-verified accounts are deleted once they are 7 days old and no verification link we sent them is still valid."));
  assert.ok(!render(null).includes("deleted after 7 days"));
  assert.ok(!read("features/legal/privacy-text.tsx").includes("deleted after 7 days"));
});

test("help on a lost authenticator matches the two-factor constants", () => {
  const html = render(null);
  const section = html.slice(html.indexOf('<section aria-labelledby="two-factor"'), html.indexOf("</section>", html.indexOf('<section aria-labelledby="two-factor"')));
  for (const s of [`${stated.recoveryCodes} recovery codes`, "each code works once", `${stated.codeAttempts} times in ${count(stated.limitMinutes, "minute")}`, "Turn off"]) assert.ok(section.includes(s), s);
  assert.ok(html.includes("does not turn off two-factor sign-in"));
});
