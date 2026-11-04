import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("CODEBASE.md documents each feature's key terms", () => {
  const doc = readFileSync(new URL("../../../docs/CODEBASE.md", import.meta.url), "utf8");
  for (const s of ["prompt-shuffle"]) assert.ok(doc.includes(s), s);
});
