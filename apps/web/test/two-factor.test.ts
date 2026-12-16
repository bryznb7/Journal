import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { qrMatrix, qrPath } from "../lib/qr";
import { cleanCode, groupedKey, recoveryCodesFile } from "../lib/two-factor";

const uri = "otpauth://totp/Nowment%3Ame%40example.test?algorithm=SHA1&digits=6&issuer=Nowment&period=30&secret=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

test("the QR matrix is square with the three finder patterns in place", () => {
  const matrix = qrMatrix(uri);
  const size = matrix.length;
  assert.ok(size >= 21 && (size - 17) % 4 === 0, `size ${size} is a QR version size`);
  assert.ok(matrix.every((row) => row.length === size));
  const finder = (top: number, left: number) => {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      const ring = Math.max(Math.abs(y - 3), Math.abs(x - 3));
      assert.equal(matrix[top + y][left + x], ring !== 2, `module ${top + y},${left + x}`);
    }
  };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  assert.deepEqual(qrMatrix(uri), matrix, "the same link always draws the same code");
});

test("the SVG path draws one unit square per dark module", () => {
  assert.equal(qrPath([[true, false], [false, true]]), "M0 0h1v1h-1zM1 1h1v1h-1z");
  const matrix = qrMatrix(uri);
  const dark = matrix.flat().filter(Boolean).length;
  assert.equal(qrPath(matrix).match(/M/g)?.length, dark);
});

test("keys and codes are shown and read the way people type them", () => {
  assert.equal(groupedKey("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"), "ABCD EFGH IJKL MNOP QRST UVWX YZ23 4567");
  assert.equal(cleanCode(" 123 456 "), "123456");
  assert.equal(cleanCode("123-456"), "123456");
  assert.equal(cleanCode(" abcde-fghjk "), "abcde-fghjk");
  assert.equal(cleanCode("12345"), "12345");
});

test("the recovery codes file lists every code once", () => {
  const codes = ["abcde-fghjk", "mnpqr-stuvw"];
  const file = recoveryCodesFile(codes, "me@example.test", new Date("2026-11-25T10:00:00Z"));
  assert.match(file, /^Nowment recovery codes\nAccount: me@example\.test\nCreated: 2026-11-25\n/);
  for (const code of codes) assert.equal(file.split("\n").filter((line) => line === code).length, 1);
});

test("sign-in asks for the code only after the API says two-factor sign-in is on", () => {
  const forms = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  assert.match(forms, /problem\.code === "two_factor_required"/);
  assert.match(forms, /autoComplete="one-time-code"/);
  assert.match(forms, /body\.code = cleanCode\(code\)/);
  assert.doesNotMatch(readFileSync(new URL("../lib/two-factor.ts", import.meta.url), "utf8"), /qrcode-generator/);
});

test("the Account page shows the two-factor card, and the QR code is drawn inline with no image request", () => {
  const page = readFileSync(new URL("../features/account/account-page.tsx", import.meta.url), "utf8");
  const card = readFileSync(new URL("../features/account/two-factor-card.tsx", import.meta.url), "utf8");
  assert.match(page, /<TwoFactorCard \/>/);
  assert.match(card, /<path d=\{qrPath\(/);
  assert.doesNotMatch(card, /<img|dangerouslySetInnerHTML/);
  for (const path of ["setup", "enable", "disable", "recovery-codes"]) assert.match(card, new RegExp(`"/api/account/two-factor/${path}"`));
});

test("two-factor actions that weaken sign-in are neutral and ask for the password first", () => {
  const card = readFileSync(new URL("../features/account/two-factor-card.tsx", import.meta.url), "utf8");
  assert.ok(!card.includes('"danger"'));
  assert.match(card, /className="secondary" onClick=\{\(\) => go\("disable"\)\}>Turn off</);
  assert.match(card, /step === "disable"[\s\S]*?\{passwordField\}/);
  assert.match(card, />Turn on two-factor</);
  assert.match(card, /Recovery codes: \{status\.recoveryCodesLeft\} left of 10/);
  assert.match(card, /<path d=\{qrPath\(matrix\)\} fill="#000" stroke="none" \/>/);
});
