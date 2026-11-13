import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = join(__dirname, "..");
const folders = ["app", "components", "features", "lib", "public"];
const binary = /\.(png|ttf|woff2)$/i;
const banned = ["data-palette", "useProtoLayout", "DAYBOOK_DEV_API"];

function files(folder: string): string[] {
  const dir = join(root, folder);
  if (!existsSync(dir)) return [];
  return (readdirSync(dir, { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[])
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

test("no prototype scaffolding ships", () => {
  const all = folders.flatMap(files);
  const name = (f: string) => f.split(/[\/]/).pop() ?? "";
  const scaffolds = all.filter((f) => /^prototype-.*\.css$/.test(name(f)) || ["prototype-layouts.tsx", "prototype-palette.tsx"].includes(name(f)));
  assert.deepEqual(scaffolds, []);
  assert.equal(existsSync(join(root, "prototype")), false);

  const texts = [...all.filter((f) => !binary.test(f)), join(root, "next.config.ts"), join(root, "package.json")];
  for (const f of texts) {
    const text = readFileSync(f, "utf8");
    for (const word of banned) assert.ok(!text.includes(word), `${f} contains ${word}`);
  }
  assert.ok(!readFileSync(join(root, "next.config.ts"), "utf8").includes("rewrites"));
});
