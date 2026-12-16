import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const LABELS = ["`dearo-kdf-v1:${", '"dearo-auth-v1"', '"dearo-wrap-v1"', '"dearo-recovery-v1"', '"dearo/e1/journal-key"', "`dearo/e1/${userId}/${field}"];
const E2E_LABELS = ["`dearo-kdf-v1:${", '"dearo-auth-v1"', '"dearo-wrap-v1"', '"dearo-recovery-v1"', '"dearo/e1/journal-key"', "`dearo/e1/${id}/type`"];

test("encryption labels keep the old product name byte for byte", () => {
  const crypto = readFileSync(new URL("../lib/crypto.ts", import.meta.url), "utf8");
  for (const label of LABELS) assert.ok(crypto.includes(label), label);
});

test("the e2e account script derives keys with the same labels", () => {
  const script = readFileSync(new URL("../../../scripts/e2e-account.mjs", import.meta.url), "utf8");
  for (const label of E2E_LABELS) assert.ok(script.includes(label), label);
});
