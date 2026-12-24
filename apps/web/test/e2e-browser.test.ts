import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("every e2e spec takes its test from e2e/browser.ts, which keeps passkey autofill off", () => {
  const folder = new URL("../e2e/", import.meta.url);
  const direct = readdirSync(folder)
    .filter((name) => name.endsWith(".ts"))
    .filter((name) => [...readFileSync(new URL(name, folder), "utf8").matchAll(/(?:import|export) (?!type\b)([^;]*?) from ["']@?playwright\/test["']/g)]
      .some(([, clause]) => !clause.startsWith("{") || /\btest\b/.test(clause)));
  assert.deepEqual(direct, ["browser.ts"]);
});
