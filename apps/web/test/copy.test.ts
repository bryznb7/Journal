import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { AGE_RULE } from "../lib/brand";

const web = (path: string) => new URL(`../${path}`, import.meta.url);
const read = (path: string) => readFileSync(web(path), "utf8");
const repo = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

function walk(dirs: string[]): [string, string][] {
  return dirs.flatMap((dir) => readdirSync(web(dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry): [string, string] => {
      const full = join(entry.parentPath, entry.name);
      return [full, readFileSync(full, "utf8")];
    }));
}

test("AC-1: no Daybook in web sources", () => {
  for (const [file, text] of walk(["app", "components", "features", "lib", "public"])) {
    assert.doesNotMatch(text.replaceAll("useDaybook", "").replaceAll("DaybookContext", "").replaceAll("X-Daybook-Contract", "").replaceAll("X-Daybook-Time-Zone", ""), /Daybook/, file);
  }
});

test("AC-1: no Dearo in web sources or Go sources", () => {
  for (const [file, text] of walk(["app", "components", "features", "lib", "public"])) {
    assert.doesNotMatch(text, /Dearo/, file);
    if (!file.replaceAll("\\", "/").endsWith("lib/crypto.ts")) assert.doesNotMatch(text, /dearo-/, file);
  }
  const api = fileURLToPath(new URL("../../api", import.meta.url));
  const goFiles = readdirSync(api, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".go") && !entry.name.endsWith("_test.go"));
  assert.ok(goFiles.length > 50);
  for (const entry of goFiles) {
    const full = join(entry.parentPath, entry.name);
    assert.doesNotMatch(readFileSync(full, "utf8"), /Dearo|dearo-/, full);
  }
});

test("AC-2: Go mail and README intro say Nowment", () => {
  const routes = repo("apps/api/internal/auth/routes.go");
  assert.ok(!routes.includes("Daybook"));
  assert.ok(!repo("README.md").split("\n## ")[0].includes("Daybook"));
  assert.ok(!repo("README.md").split("\n## ")[0].includes("Dearo"));
  for (const text of [routes, read("public/offline.html"), read("public/sw.js")]) assert.ok(text.includes("Nowment"));
});

test("AC-5: internal names stay", () => {
  assert.ok(read("app/page.tsx").includes("daybook_session") || read("app/not-found.tsx").includes("daybook_session"));
  assert.ok(read("features/journal/day-editor.tsx").includes("daybook:${userId}:journal-onboarding-dismissed"));
  assert.ok(read("lib/theme.ts").includes("daybook:theme"));
  assert.ok(read("public/sw.js").includes('key.startsWith("daybook-")'));
});

test("AC-9: AGE_RULE wording", () => {
  assert.equal(AGE_RULE, "I'm 13 or older. If my country asks for a parent's OK at my age, I have it.");
});

test("AC-10: AGE_RULE lives in brand.ts only", () => {
  const holders = walk(["app", "components", "features", "lib"]).filter(([, text]) => text.includes(AGE_RULE)).map(([file]) => file.replaceAll("\\", "/"));
  assert.equal(holders.length, 1, holders.join(", "));
  assert.ok(holders[0].endsWith("lib/brand.ts"));
});

test("AC-11: auth form uses AGE_RULE", () => {
  assert.ok(read("features/account/auth-forms.tsx").includes("AGE_RULE"));
});

test("AC-11: privacy and terms quote AGE_RULE", () => {
  for (const file of ["features/legal/privacy-text.tsx", "features/legal/terms-text.tsx"]) assert.ok(read(file).includes("AGE_RULE"), file);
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
