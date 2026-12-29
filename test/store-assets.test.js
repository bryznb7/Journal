import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const dir = new URL("../store/google-play/", import.meta.url);
const size = (name) => { const b = readFileSync(new URL(name, dir)); assert.equal(b.toString("ascii", 1, 4), "PNG", name); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test("the Play listing images have the sizes Play asks for", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
  assert.deepEqual(files, ["1-home.png", "2-journal.png", "3-thoughts.png", "4-memories.png", "5-account.png", "feature-graphic.png"]);
  assert.deepEqual(size("feature-graphic.png"), [1024, 500]);
  for (const f of files.filter((f) => f !== "feature-graphic.png")) assert.deepEqual(size(f), [1080, 1920], f);
});

test("store-assets.mjs answers every /api request itself and serves only on loopback", () => {
  const script = readFileSync(new URL("../scripts/store-assets.mjs", import.meta.url), "utf8");
  assert.match(script, /context\.route\("\*\*\/api\/\*\*", \(route\) => route\.fulfill\(answer\(/);
  assert.match(script, /"-H", "127\.0\.0\.1"/);
  assert.match(script, /serviceWorkers: "block"/);
  assert.doesNotMatch(script, /(NOWMENT|DAYBOOK)_ORIGIN|deploy\/\.env|process\.env\.(?!PATH)/, "no real stack or settings are read");
});
