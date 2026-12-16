import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeleteAccountText } from "../features/help/delete-account-text";
import { HelpText } from "../features/help/help-text";
import { CONTACT_FALLBACK } from "../features/legal/legal-page";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const root = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const render = (email: string | null) => renderToStaticMarkup(createElement(DeleteAccountText, { email })).replaceAll("<!-- -->", "").replaceAll("&#x27;", "'");

test("the deletion page Play links to is a dynamic server page", () => {
  const page = read("app/delete-account/page.tsx");
  assert.ok(!page.includes('"use client"'));
  assert.ok(page.includes("await connection()"));
  assert.ok(page.includes("contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)"));
});

test("it names the app, gives the steps and says what is deleted and kept", () => {
  const html = render("help@example.com");
  assert.match(html, /<h1 class="title">Delete your Nowment account<\/h1>/);
  for (const id of ["steps", "deleted", "kept", "no-access"]) assert.ok(html.includes(`<section aria-labelledby="${id}"`), id);
  for (const href of ["/sign-in", "/settings#profile", "/help#export", "/forgot-password"]) assert.ok(html.includes(`href="${href}"`), href);
  for (const s of ["Delete my account", "current password", "cannot be undone", "journal entries", "version history", "thoughts", "goals", "reminders", "two-factor", "recovery codes", "sessions"]) assert.ok(html.includes(s), s);
  assert.ok(html.includes('href="mailto:help@example.com?subject=Delete%20my%20Nowment%20account"'));
  const noContact = render(null);
  assert.ok(noContact.includes(CONTACT_FALLBACK));
  assert.ok(!noContact.includes("mailto:"));
});

test("its retention numbers match the backup job and the privacy text", () => {
  const weekly = root("scripts/backup-postgres.sh").match(/--keep-weekly (\d+)/)?.[1];
  assert.equal(weekly, "8");
  const privacy = read("features/legal/privacy-text.tsx");
  assert.ok(privacy.includes(`${weekly} weekly snapshots, so deleted data can remain in backups for about ${weekly} weeks`));
  assert.ok(privacy.includes("deleted after 14 days"));
  const html = render(null);
  assert.ok(html.includes(`about ${weekly} weeks`));
  assert.ok(html.includes("deleted after 14 days"));
});

test("Help points people who cannot sign in to the deletion page", () => {
  const help = renderToStaticMarkup(createElement(HelpText, { email: null }));
  const section = help.slice(help.indexOf('<section aria-labelledby="delete"'), help.indexOf("</section>", help.indexOf('<section aria-labelledby="delete"')));
  assert.ok(section.includes('href="/delete-account"'));
});
