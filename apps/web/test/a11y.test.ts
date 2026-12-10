import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuthPage } from "../features/account/auth-page";
import { HelpText } from "../features/help/help-text";
import { LandingPage } from "../features/landing/landing-page";
import { PrivacyText } from "../features/legal/privacy-text";
import { TermsText } from "../features/legal/terms-text";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const LEGAL = {
  DAYBOOK_LEGAL_OPERATOR: "Jane Owner", DAYBOOK_LEGAL_REGION: "Germany", DAYBOOK_LEGAL_HOST: "Example Hosting", DAYBOOK_LEGAL_BACKUP_PROVIDER: "Example Backups",
  DAYBOOK_LEGAL_EMAIL_PROVIDER: "Example Mail", DAYBOOK_LEGAL_GOVERNING_LAW: "the laws of Germany", DAYBOOK_LEGAL_EFFECTIVE_DATE: "2026-12-01",
};
const TitledAuthPage = () => AuthPage({ title: "T", children: null });
const pages: Record<string, string> = {
  landing: renderToStaticMarkup(createElement(LandingPage)),
  auth: renderToStaticMarkup(createElement(TitledAuthPage)),
  privacy: renderToStaticMarkup(createElement(PrivacyText, { env: LEGAL })),
  terms: renderToStaticMarkup(createElement(TermsText, { env: LEGAL })),
  help: renderToStaticMarkup(createElement(HelpText, { email: null })),
};

function files(dir: string): string[] {
  return readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "(authenticated)" ? [] : files(`${dir}/${e.name}`)) : [`${dir}/${e.name}`]);
}

test("AC-32 one public h1 and labelled sections", () => {
  for (const [name, html] of Object.entries(pages)) {
    assert.equal(html.split("<h1").length - 1, 1, `${name} h1 count`);
    assert.match(html, /<h1\b[^>]*\sclass="[^"]+"/, `${name} styled h1`);
    for (const m of html.matchAll(/aria-labelledby="([^"]+)"/g)) assert.ok(html.includes(`id="${m[1]}"`), `${name} id ${m[1]}`);
  }
  for (const f of ["forgot-password", "reset-password", "sign-in/[[...sign-in]]", "sign-up/[[...sign-up]]", "verify-email"]) {
    assert.ok(read(`app/${f}/page.tsx`).includes("import { AuthPage }"), f);
  }
  assert.ok(read("features/not-found/not-found-view.tsx").includes("import { PublicShell }"));
  for (const f of files("app")) if (/\.tsx?$/.test(f)) assert.ok(!read(f).includes("PageHeading"), f);
  assert.ok(read("app/layout.tsx").includes('lang="en"'));
});
