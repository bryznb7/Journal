import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ForgotPasswordForm, SignInForm, SignUpForm } from "../features/account/auth-forms";
import { botCheckSize, botCheckTheme } from "../features/account/bot-check";

test("sign-up form requires the age confirmation checkbox before Create account", () => {
  const html = renderToStaticMarkup(createElement(SignUpForm));
  const box = html.search(/<input[^>]*type="checkbox"[^>]*required|<input[^>]*required[^>]*type="checkbox"/);
  assert.ok(box >= 0, "required checkbox");
  assert.ok(html.includes("I&#x27;m 13 or older, and if I&#x27;m under the age of digital consent in my country, my parent or guardian agrees."));
  assert.ok(box < html.indexOf(">Create account</button>"));
});

const KEY = "1x00000000000000000000AA";

for (const [name, Form, button] of [["SignUpForm", SignUpForm, "Create account"], ["ForgotPasswordForm", ForgotPasswordForm, "Send reset link"]] as const) {
  test(`${name} shows the bot check before ${button} and disables it until a token arrives`, () => {
    const html = renderToStaticMarkup(createElement(Form, { siteKey: KEY }));
    const widget = html.indexOf('class="bot-check"');
    const submit = html.indexOf(`>${button}</button>`);
    assert.ok(widget >= 0 && widget < submit, "widget before button");
    assert.match(html.slice(html.lastIndexOf("<button", submit), submit), /disabled/);
  });
  test(`${name} without a site key has no bot check and an enabled ${button}`, () => {
    const html = renderToStaticMarkup(createElement(Form));
    assert.ok(!html.includes("bot-check"));
    assert.doesNotMatch(html.slice(html.lastIndexOf("<button", html.indexOf(`>${button}</button>`)), html.indexOf(`>${button}</button>`)), /disabled/);
  });
}

test("SignInForm with a site key shows no bot check until the API asks for one", () => {
  const html = renderToStaticMarkup(createElement(SignInForm, { siteKey: KEY }));
  const submit = html.indexOf(">Sign in</button>");
  assert.ok(submit >= 0);
  assert.ok(!html.includes("bot-check"));
  assert.doesNotMatch(html.slice(html.lastIndexOf("<button", submit), submit), /disabled/);
});

test("botCheckSize is compact below 300px", () => {
  assert.equal(botCheckSize(222), "compact");
  assert.equal(botCheckSize(299), "compact");
  assert.equal(botCheckSize(300), "normal");
  assert.equal(botCheckSize(400), "normal");
});

test("botCheckTheme follows an explicit appearance and otherwise auto", () => {
  assert.equal(botCheckTheme("light"), "light");
  assert.equal(botCheckTheme("dark"), "dark");
  for (const mode of ["system", "", undefined]) assert.equal(botCheckTheme(mode), "auto");
});
