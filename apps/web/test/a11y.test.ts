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
const pages: Record<string, string> = {
  landing: renderToStaticMarkup(createElement(LandingPage)),
  // eslint-disable-next-line react/no-children-prop -- AuthPage's props type requires children
  auth: renderToStaticMarkup(createElement(AuthPage, { title: "T", children: null })),
  privacy: renderToStaticMarkup(createElement(PrivacyText, { env: {} })),
  terms: renderToStaticMarkup(createElement(TermsText, { env: {} })),
  help: renderToStaticMarkup(createElement(HelpText, { email: null })),
};

function files(dir: string): string[] {
  return readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "(authenticated)" ? [] : files(`${dir}/${e.name}`)) : [`${dir}/${e.name}`]);
}

test("AC-32 one public h1 and labelled sections", () => {
  for (const [name, html] of Object.entries(pages)) {
    assert.equal(html.split("<h1").length - 1, 1, `${name} h1 count`);
    assert.ok(html.includes('<h1 class="public-h1"'), `${name} public-h1`);
    for (const m of html.matchAll(/aria-labelledby="([^"]+)"/g)) assert.ok(html.includes(`id="${m[1]}"`), `${name} id ${m[1]}`);
  }
  for (const f of ["forgot-password", "reset-password", "sign-in/[[...sign-in]]", "sign-up/[[...sign-up]]", "verify-email"]) {
    assert.ok(read(`app/${f}/page.tsx`).includes("import { AuthPage }"), f);
  }
  assert.ok(read("app/not-found.tsx").includes("import { AuthPage }"));
  for (const f of files("app")) if (/\.tsx?$/.test(f)) assert.ok(!read(f).includes("PageHeading"), f);
  assert.ok(read("app/layout.tsx").includes('lang="en"'));
});
