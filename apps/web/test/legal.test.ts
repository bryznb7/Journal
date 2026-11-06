import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LegalPage } from "../features/legal/legal-page";
import { PRODUCT_NAME } from "../lib/brand";
import { contactEmail } from "../lib/contact";

test("contactEmail rejects empty, malformed and injectable values", () => {
  const bad = [undefined, "", "   ", "not-an-email", "a@b", "a b@c.d", "x@y.z?subject=hi", `${"a".repeat(245)}@example.com`,
    "a@b.co,c@d.co", "a@b.co;c@d.co", "a@b.co&bcc=x@y.z", "a<b>@c.de", 'a"b@c.de'];
  for (const raw of bad) assert.equal(contactEmail(raw), null, String(raw));
});

test("contactEmail returns the trimmed address", () => {
  assert.equal(contactEmail(" owner@example.test "), "owner@example.test");
});

test("contactEmail accepts 254 characters and rejects 255", () => {
  const at = (n: number) => `${"a".repeat(n - "@example.com".length)}@example.com`;
  assert.equal(contactEmail(at(254)), at(254));
  assert.equal(contactEmail(at(255)), null);
});

test("LegalPage renders the mailto link or the fallback", () => {
  const html = (email: string | null) => renderToStaticMarkup(createElement(LegalPage, { title: "T", email }, null));
  assert.ok(html("owner@example.test").includes('href="mailto:owner@example.test"'));
  const none = html(null);
  assert.ok(none.includes("Contact details have not been set up for this installation yet."));
  assert.ok(!none.includes("mailto:"));
});

test("the product name lives in brand.ts", () => {
  assert.ok(PRODUCT_NAME.length > 0);
});

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const root = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const pages = ["app/privacy/page.tsx", "app/terms/page.tsx"];

test("legal pages take the product name from brand.ts and read the contact address per request", () => {
  for (const file of [...pages, "features/legal/legal-page.tsx"]) assert.ok(!read(file).includes("Daybook"), `${file} hard-codes the name`);
  for (const file of pages) {
    const src = read(file);
    for (const s of ["PRODUCT_NAME", "await connection()", "process.env.DAYBOOK_CONTACT_EMAIL"]) assert.ok(src.includes(s), `${file}: ${s}`);
    assert.ok(!src.includes("use client"), file);
  }
});

test("the legal frame links the contact address and falls back", () => {
  const src = read("features/legal/legal-page.tsx");
  for (const s of ["mailto:", "Contact details have not been set up for this installation yet.", "Last updated 6 November 2026", "PublicShell"]) assert.ok(src.includes(s), s);
});

test("the privacy page says what it must plainly", () => {
  const src = read("app/privacy/page.tsx");
  for (const s of ["not end-to-end encrypted", "run by an individual"]) assert.ok(src.includes(s), s);
  assert.ok(!/\d+\s*years? old/.test(src));
});

test("the footer links both legal pages and the sign-up form states the agreement", () => {
  const shell = read("features/landing/public-shell.tsx");
  const footer = shell.slice(shell.indexOf("<footer"));
  for (const s of ['href="/privacy"', 'href="/terms"']) assert.ok(footer.includes(s), s);
  const all = read("features/account/auth-forms.tsx");
  const start = all.indexOf("export function SignUpForm");
  const form = all.slice(start, all.indexOf("export function", start + 1));
  for (const s of ["By creating an account you agree to the", 'href="/terms"', 'href="/privacy"']) assert.ok(form.includes(s), s);
  assert.ok(!form.includes('type="checkbox"'));
});

test("deploy files pass the contact address to the web service", () => {
  assert.ok(root("deploy/compose.yaml").includes("DAYBOOK_CONTACT_EMAIL: ${DAYBOOK_CONTACT_EMAIL:-}"));
  assert.ok(root("deploy/.env.example").includes("DAYBOOK_CONTACT_EMAIL="));
});
