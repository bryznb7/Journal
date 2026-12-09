import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ForgotPasswordForm, ResetPasswordForm, SignInForm, SignUpForm, VerifyEmailForm, readVerifyLink } from "../features/account/auth-forms";
import { AuthPage } from "../features/account/auth-page";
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

const page = (Form: (props: { siteKey?: string }) => unknown, siteKey?: string) =>
  renderToStaticMarkup(createElement(AuthPage, null, createElement(Form as never, { siteKey })));

test("every auth form sits on one leaf with its own single h1 that names the leaf", () => {
  for (const Form of [SignInForm, SignUpForm, ForgotPasswordForm, VerifyEmailForm, ResetPasswordForm]) {
    const html = page(Form as never, KEY);
    assert.equal(html.split("<h1").length - 1, 1, Form.name);
    assert.match(html, /<section class="leaf leaf-perforated [^"]*" aria-labelledby="auth-title">/, Form.name);
    assert.match(html, /<h1 id="auth-title" tabindex="-1"/, Form.name);
    assert.doesNotMatch(html, /daybook-auth-form|public-h1/, Form.name);
  }
});

test("sign-in shows the centred leaf: username email, a Show password toggle, Forgot and a quiet Create an account line", () => {
  const html = page(SignInForm as never);
  assert.ok(html.includes(">Welcome back</h1>"));
  assert.match(html, /<input[^>]*id="sign-in-email"[^>]*autoComplete="username webauthn"[^>]*autoCapitalize="none"[^>]*autoCorrect="off"/i);
  assert.ok(!html.includes("Sign in with a passkey"), "the passkey button waits for the browser to say it can");
  assert.match(html, /<input[^>]*id="sign-in-password"[^>]*type="password"[^>]*autoComplete="current-password"/i);
  assert.match(html, /<button type="button"[^>]*aria-pressed="false" aria-controls="sign-in-password">Show<span class="visually-hidden"> password<\/span><\/button>/);
  assert.ok(html.includes(">Forgot your password?</a>"));
  assert.match(html, /<span>New here\?<\/span><a [^>]*href="\/sign-up"[^>]*>Create an account<\/a>/);
  assert.ok(!html.includes('role="alert"'), "no error line until something fails");
  assert.ok(!html.includes(">Create account<"), "the shell has no competing Create account action");
});

test("sign-up keeps the API fields and the agreement, with the allowlist note only after the server says signup is closed", () => {
  const html = page(SignUpForm as never);
  assert.match(html, /<input[^>]*id="sign-up-name"[^>]*autoComplete="nickname"[^>]*maxLength="80"/i);
  assert.match(html, /<input[^>]*id="sign-up-password"[^>]*minLength="12"[^>]*aria-describedby="sign-up-password-hint"/i);
  assert.ok(!html.includes("added for you"));
  const src = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  for (const s of ['if (problem.code === "signup_closed") setInviteOnly(true)', "This Dearo is invite-only and that address isn’t on its list. Ask the person who runs it to add you.", "Sign up with the email address the person who runs this Dearo added for you."]) assert.ok(src.includes(s), s);
});

test("a failed sign-in keeps the email, clears and focuses the password and points both fields at the alert", () => {
  const src = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  const form = src.slice(src.indexOf("export function SignInForm"), src.indexOf("export function SignUpForm"));
  assert.match(form, /problem\.code === "invalid_credentials"\) \{[^}]*setPassword\(""\)/);
  assert.ok(!/setEmail\(""\)/.test(form));
  assert.ok(form.includes('if (problem.code === "invalid_credentials") passwordInput.current?.focus()'));
  assert.ok(form.includes('errorId="sign-in-error"') && form.includes('<FormError id="sign-in-error">'));
  for (const s of ["Signing in as", "Use a recovery code", 'id="sign-in-recovery"', "location.assign(returnTo())"]) assert.ok(form.includes(s), s);
});

test("a verify-email link asks for the sign-up password, confirms an email change, or is invalid", () => {
  assert.deepEqual(readVerifyLink("#token=abc"), { token: "abc", emailToken: "", email: "" });
  assert.deepEqual(readVerifyLink("#token=abc&email=ann%40example.com"), { token: "abc", emailToken: "", email: "ann@example.com" });
  assert.deepEqual(readVerifyLink("#token=abc&purpose=verify"), { token: "abc", emailToken: "", email: "" });
  assert.deepEqual(readVerifyLink("#token=abc&purpose=other"), { token: "abc", emailToken: "", email: "" });
  assert.deepEqual(readVerifyLink("#token=abc&purpose=email&email=ann%40example.com"), { token: "", emailToken: "abc", email: "" });
  for (const fragment of ["", "#", "#purpose=email", "#token=", "#token=&purpose=email"]) assert.deepEqual(readVerifyLink(fragment), { token: "", emailToken: "", email: "" }, fragment);
});

test("verify-email renders the waiting message on the server, before it can read the fragment", () => {
  const html = renderToStaticMarkup(createElement(VerifyEmailForm));
  assert.match(html, /<p role="status" class="[^"]*">Verifying your email…<\/p>/);
  assert.doesNotMatch(html, /verify-password|verify-resend-email|This verification link is invalid/);
});
