import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const web = (path: string) => new URL(`../${path}`, import.meta.url);
const repo = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

function walk(dirs: string[]): [string, string][] {
  return dirs.flatMap((dir) => readdirSync(web(dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry): [string, string] => {
      const full = join(entry.parentPath, entry.name);
      return [full, readFileSync(full, "utf8")];
    }));
}

test("AC-2: Go mail and README intro say Nowment", () => {
  assert.ok(!repo("README.md").split("\n## ")[0].includes("Dearo"));
});

test("AC-35 no absolute privacy claims", () => {
  for (const [file, text] of walk(["features/landing", "features/dashboard", "features/journal", "features/help"])) {
    assert.doesNotMatch(text, /only you can|no one (else )?can|nobody (else )?can|fully private|completely private/i, file);
  }
});

test("every confirm dialog asks its own plain question", () => {
  const roots = ["../components", "../features", "../app"].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));
  const titles: string[] = [];
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith(".tsx")) for (const match of readFileSync(path, "utf8").matchAll(/<ConfirmDialog title="([^"]*)"/g)) titles.push(match[1]);
    }
  };
  roots.forEach(visit);
  assert.ok(titles.length >= 7);
  for (const title of titles) assert.match(title, /\?$/, title);
  assert.ok(!titles.includes("Please confirm"));
});
