import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import manifest from "../app/manifest";

const m = manifest();

test("manifest has the fields browsers need to offer installation", () => {
  assert.equal(m.name, "Nowment");
  assert.equal(m.short_name, "Nowment");
  assert.equal(m.display, "standalone");
  assert.equal(m.start_url, "/dashboard");
  assert.ok(m.icons?.some((icon) => icon.sizes === "192x192"));
  assert.ok(m.icons?.some((icon) => icon.sizes === "512x512"));
  assert.ok(m.icons?.some((icon) => icon.purpose === "maskable"));
});

test("every manifest icon and screenshot is a file served from public/", () => {
  for (const image of [...(m.icons ?? []), ...(m.screenshots ?? [])]) {
    assert.ok(image.src.startsWith("/"), image.src);
    assert.ok(existsSync(join(__dirname, "..", "public", image.src)), `${image.src} is missing from public/`);
  }
});

test("shortcuts stay inside the app scope and there is one wide and one narrow screenshot", () => {
  for (const shortcut of m.shortcuts ?? []) assert.ok(shortcut.url.startsWith("/"), shortcut.url);
  assert.deepEqual((m.shortcuts ?? []).map((s) => s.url), ["/journal", "/thoughts/new"]);
  assert.deepEqual((m.screenshots ?? []).map((s) => s.form_factor).sort(), ["narrow", "wide"]);
});
