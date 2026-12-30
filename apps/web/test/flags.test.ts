import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { enabledFlags } from "../lib/flags";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("NOWMENT_FLAGS turns on registered names only", () => {
  const reg = { alpha: { on: false }, beta: { on: false }, gamma: { on: true } };
  assert.deepEqual([...enabledFlags(" alpha, ,Beta,unknown", reg)].sort(), ["alpha", "gamma"]);
  assert.deepEqual([...enabledFlags(undefined, reg)], ["gamma"]);
});

test("flagOn reads the setting per request", () => {
  const src = read("lib/flags.ts");
  assert.ok(src.includes("await connection()"));
  assert.ok(src.includes("process.env.NOWMENT_FLAGS"));
});
