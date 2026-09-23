import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("font aliases are defined where Next font variables exist", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const root = /^:root\s*\{([\s\S]*?)^\}/m.exec(css)?.[1] ?? "";
  const body = /^body\s*\{([^}]*)\}/m.exec(css)?.[1] ?? "";
  assert.doesNotMatch(root, /--(?:reading|ui):/);
  assert.match(body, /--reading:\s*var\(--font-newsreader\)/);
  assert.match(body, /--ui:\s*var\(--font-jakarta\)/);
});

test("search control and dashboard cards retain legacy desktop and mobile metrics", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const mobile = css.slice(css.indexOf("@media (max-width: 760px)"));
  assert.match(css, /input\s*\{[^}]*font:\s*inherit/);
  assert.match(css, /input\s*\{[^}]*padding:\s*\.68rem\s+\.8rem/);
  assert.match(css, /input\s*\{[^}]*border:\s*1px solid var\(--border\)/);
  assert.match(css, /\.journal-streak-card\s*\{[^}]*min-height:\s*10\.6rem/);
  assert.match(css, /\.journal-month-card\s*\{[^}]*min-height:\s*11\.3rem/);
  assert.match(css, /\.journal-streak-card h2,\s*\.journal-month-card h2\s*\{[^}]*font-size:\s*1\.25rem/);
  assert.match(css, /\.journal-month-card dl > div\s*\{[^}]*padding:\s*\.6rem 0/);
  assert.match(css, /\.journal-month-card dl > div \+ div\s*\{[^}]*border-top:\s*1px solid var\(--border\)/);
  assert.match(css, /\.journal-month-card dd\s*\{[^}]*font-size:\s*\.9rem/);
  assert.match(mobile, /\.journal-streak-card,\s*\.journal-month-card\s*\{[^}]*padding:\s*\.75rem/);
});
