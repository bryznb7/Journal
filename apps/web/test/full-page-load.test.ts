import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fullPageLoad } from "../lib/full-page-load";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("fullPageLoad leaves with location.assign, a full page load to the path", (t) => {
  const assigned: string[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { value: { assign: (path: string) => assigned.push(path) }, configurable: true, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "location", original);
    else delete (globalThis as { location?: unknown }).location;
  });
  fullPageLoad("/sign-in");
  assert.deepEqual(assigned, ["/sign-in"]);
});

test("ADR 0033: sign-out, password change, account deletion and sign-up verification leave through fullPageLoad", () => {
  const shell = read("components/app-shell.tsx");
  const signOut = shell.slice(shell.indexOf("const signOutNow"), shell.indexOf("const signOut ="));
  assert.match(signOut, /identity\.sync\(null\);\s*fullPageLoad\("\/sign-in"\);/);
  const account = read("features/account/account-page.tsx");
  assert.match(account, /await change\("\/api\/account\/password", "PUT", await passwordChange\(account\.email, currentPassword, newPassword\)\);\s*fullPageLoad\("\/sign-in"\);/);
  assert.match(account, /forgetOfflineUser\(localStorage\); \} catch \{\}\s*await forgetDeviceKey\(Number\(userId\)\)\.catch\(\(\) => \{\}\);\s*fullPageLoad\("\/sign-up"\);/);
  const forms = read("features/account/auth-forms.tsx");
  assert.match(forms, /sendPassword<SignedIn>\("\/api\/auth\/verify", account, password, \{ token, purpose: "verify" \}\);\s*await finishSignIn\(answer, wrapKey, setSetup, \(\) => fullPageLoad\("\/dashboard"\)\);/);
  for (const source of [shell, account, forms]) assert.doesNotMatch(source, /location\.assign\("/);
});
