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

// Token blocks contain no nested braces, so the first "}" ends the block.
function block(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} block exists`);
  return css.slice(start, css.indexOf("}", start));
}

test("section colours and heat ramp match the spec in light and dark", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const light = block(css, ":root");
  const dark = block(css, '[data-theme="dark"]');
  const system = block(css, '[data-theme="system"]');
  const expected: Record<string, [string, string]> = {
    "--c-journal": ["#008c9e", "#2799ad"],
    "--c-memories": ["#b7791f", "#b8822e"],
    "--c-thoughts": ["#7a52cc", "#8a74d4"],
    "--c-wishlist": ["#d0475f", "#d65c84"],
    "--heat-4": ["#006f7e", "#72cfdb"],
    "--text": ["#1c1c1a", "#ededea"],
    "--accent": ["#1c1c1a", "#ededea"],
  };
  for (const [name, [l, d]] of Object.entries(expected)) {
    assert.match(light, new RegExp(`${name}: ${l}`), `${name} light`);
    assert.match(dark, new RegExp(`${name}: ${d}`), `${name} dark`);
    assert.match(system, new RegExp(`${name}: ${d}`), `${name} system dark`);
  }
  assert.doesNotMatch(css, /plum|#73506d/i);
});
