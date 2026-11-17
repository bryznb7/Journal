import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SignUpForm } from "../features/account/auth-forms";

test("sign-up form requires the age confirmation checkbox before Create account", () => {
  const html = renderToStaticMarkup(createElement(SignUpForm));
  const box = html.search(/<input[^>]*type="checkbox"[^>]*required|<input[^>]*required[^>]*type="checkbox"/);
  assert.ok(box >= 0, "required checkbox");
  assert.ok(html.includes("I&#x27;m 13 or older, and if I&#x27;m under the age of digital consent in my country, my parent or guardian agrees."));
  assert.ok(box < html.indexOf(">Create account</button>"));
});
