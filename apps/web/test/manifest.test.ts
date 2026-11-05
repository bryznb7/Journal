import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import manifest from "../app/manifest";

const m = manifest();

test("manifest has the fields browsers need to offer installation", () => {
  assert.equal(m.name, "Daybook");
  assert.equal(m.display, "standalone");
  assert.equal(m.start_url, "/dashboard");
  assert.ok(m.icons?.some((icon) => icon.sizes === "192x192"));
  assert.ok(m.icons?.some((icon) => icon.sizes === "512x512"));
  assert.ok(m.icons?.some((icon) => icon.purpose === "maskable"));
});

test("every manifest icon is a file served from public/", () => {
  for (const icon of m.icons ?? []) {
    assert.ok(icon.src.startsWith("/"), icon.src);
    assert.ok(existsSync(join(__dirname, "..", "public", icon.src)), `${icon.src} is missing from public/`);
  }
});
