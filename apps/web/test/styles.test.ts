import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("font aliases are defined where Next font variables exist", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const root = /^:root\s*\{([\s\S]*?)^\}/m.exec(css)?.[1] ?? "";
  const body = /^body\s*\{([^}]*)\}/m.exec(css)?.[1] ?? "";
  assert.doesNotMatch(root, /--(?:reading|ui):/);
  assert.match(body, /--reading:\s*var\(--font-newsreader\)/);
  assert.match(body, /--ui:\s*var\(--font-jakarta\)/);
});

test("text inputs keep their size, border and inherited font", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /input\s*\{[^}]*font:\s*inherit/);
  assert.match(css, /input\s*\{[^}]*padding:\s*\.68rem\s+\.8rem/);
  assert.match(css, /input\s*\{[^}]*border:\s*1px solid var\(--control-border\)/);
});

// Token blocks contain no nested braces, so the first "}" ends the block.
function block(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} block exists`);
  return css.slice(start, css.indexOf("}", start));
}

const TOKENS: Record<string, [string, string]> = {
  "--page": ["#f7f5f0", "#161616"],
  "--surface": ["#ffffff", "#1f1f1f"],
  "--frame": ["#efece4", "#0f0f0f"],
  "--surface-subtle": ["#eae8e3", "#232323"],
  "--select": ["#e1dfdb", "#2c2c2b"],
  "--hairline": ["#e2ddd2", "#2c2c2c"],
  "--control-border": ["#8c867b", "#827e77"],
  "--text": ["#1a1a1a", "#f2efe8"],
  "--text-muted": ["#656463", "#a7a5a1"],
  "--accent": ["#e8652b", "#f07a43"],
  "--on-accent": ["#1a1a1a", "#1a1a1a"],
  "--accent-mark": ["#b9471a", "#f07a43"],
  "--ok": ["#2f7d55", "#79c79b"],
  "--warn": ["#a2650f", "#e3b25e"],
  "--bad": ["#b3363f", "#f0a19c"],
  "--heat-0": ["#e3e1dd", "#2a2a29"],
  "--heat-1": ["#f2c7b1", "#5c3624"],
  "--heat-2": ["#efa482", "#904e2f"],
  "--heat-3": ["#eb8252", "#c4663a"],
  "--heat-4": ["#e8652b", "#f07a43"],
};

function themeBlocks(): Record<string, string> {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  return { light: block(css, ":root"), dark: block(css, '[data-theme="dark"]'), "system dark": block(css, '[data-theme="system"]') };
}

test("tokens match the spec table in light, dark and system dark", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  for (const [mode, text] of Object.entries(themeBlocks())) {
    const i = mode === "light" ? 0 : 1;
    for (const [name, values] of Object.entries(TOKENS)) {
      assert.match(text, new RegExp(`[ \t]${name}: ${values[i]};`), `${name} ${mode}`);
    }
    assert.doesNotMatch(text, /(?:^|\s)--(?:border|danger|sec|c-journal|c-memories|c-thoughts|c-wishlist|t-[123]):/, `${mode} has no removed token`);
  }
  assert.doesNotMatch(css, /plum|#73506d/i);
});

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("colour pairs meet WCAG contrast", () => {
  for (const [mode, text] of Object.entries(themeBlocks())) {
    const hex = (name: string) => new RegExp(`[ \t]${name}: (#[0-9a-f]{6});`).exec(text)?.[1] ?? assert.fail(`${name} ${mode}`);
    const check = (fg: string, bg: string, min: number) => assert.ok(ratio(hex(fg), hex(bg)) >= min, `${fg} on ${bg} ${mode}: ${ratio(hex(fg), hex(bg)).toFixed(2)} < ${min}`);
    for (const fg of ["--text", "--text-muted"]) for (const bg of ["--page", "--surface", "--frame"]) check(fg, bg, 4.5);
    check("--on-accent", "--accent", 4.5);
    for (const fg of ["--ok", "--warn", "--bad", "--text-muted"]) check(fg, "--surface", 4.5);
    check("--accent-mark", "--page", 3);
    for (const bg of ["--page", "--surface"]) check("--control-border", bg, 3);
  }
});

test("no var() refers to a removed token", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /var\(--(?:border|danger|sec|c-|t-)/);
});

test("journal footer sticks above the keyboard and the sign-up notice is styled", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.journal-column \.paper-foot\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/);
  assert.ok(css.includes(".daybook-auth-form .auth-notice"));
  assert.ok(readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8").includes('interactiveWidget: "resizes-content"'));
});

test("no section colour remains in source", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const bad = /--c-(journal|memories|thoughts|wishlist)|--sec\b|--t-[123]\b|\bs-(journal|memories|thoughts|wishlist|home)\b|\bs-\$\{/;
  const hits: string[] = [];
  for (const dir of ["app", "components", "features"]) {
    for (const rel of readdirSync(join(root, dir), { recursive: true }) as string[]) {
      const file = `${dir}/${rel.replaceAll("\\", "/")}`;
      if (!/\.(ts|tsx|css)$/.test(file)) continue;
      readFileSync(join(root, file), "utf8").split("\n").forEach((line, i) => { if (bad.test(line)) hits.push(`${file}:${i + 1}`); });
    }
  }
  assert.deepEqual(hits, []);
});

test("Home markup carries no s-* class", async () => {
  const { HomeView } = await import("../features/dashboard/home-view");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const dashboard = { month: { daysWritten: 0, wordsWritten: 0, elapsedDays: 5, completionPercent: 0 }, streak: { count: 0, endsOn: null }, recentThoughts: [], wishlist: { active: 0, completed: 0, dropped: 0 }, birthDate: "1990-06-15", activity: [] };
  const m = { today: "2027-01-05", name: "Sam", greeting: "Good morning", prompt: "p", startedToday: false, onNewPrompt: () => {}, memories: null, goals: [], dashboard };
  assert.ok(!renderToStaticMarkup(createElement(HomeView, { m })).includes(" s-"));
});
