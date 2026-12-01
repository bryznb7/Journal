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
  assert.match(body, /--reading:\s*var\(--font-literata\)/);
  assert.match(body, /--ui:\s*var\(--font-figtree\)/);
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
  "--page": ["#e9eef2", "#12181d"],
  "--grid": ["#dce4eb", "#19222a"],
  "--surface": ["#ffffff", "#1b242b"],
  "--frame": ["#dfe6ec", "#0d1216"],
  "--surface-subtle": ["#f2f5f8", "#222d35"],
  "--select": ["#e2eaf1", "#2b3842"],
  "--hairline": ["#e1e8ee", "#2a353e"],
  "--rule": ["#e9eff4", "#25303a"],
  "--control-border": ["#7b8893", "#6d7c88"],
  "--text": ["#1e2a32", "#e7edf1"],
  "--text-muted": ["#56636d", "#9dabb5"],
  "--accent": ["#1e2a32", "#e7edf1"],
  "--on-accent": ["#ffffff", "#12181d"],
  "--accent-mark": ["#c8492b", "#f28a6e"],
  "--tab-journal": ["#ee6a4d", "#f07c62"],
  "--tab-thoughts": ["#3ba3d9", "#5bb4e3"],
  "--tab-memories": ["#e9b949", "#e8c060"],
  "--tab-wishlist": ["#34a37f", "#4cb892"],
  "--ok": ["#1f7552", "#6fcf9f"],
  "--warn": ["#8a5a00", "#e3b25e"],
  "--bad": ["#b3363f", "#f0a19c"],
  "--heat-0": ["#e3e9ee", "#24303a"],
  "--heat-1": ["#fbd3c7", "#4d2f28"],
  "--heat-2": ["#f6a48d", "#7d3f30"],
  "--heat-3": ["#ee7a5c", "#b8553c"],
  "--heat-4": ["#d9573a", "#f07c62"],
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

test("each section has an index tab colour in every theme", () => {
  for (const [mode, text] of Object.entries(themeBlocks())) {
    for (const section of ["journal", "thoughts", "memories", "wishlist"]) assert.match(text, new RegExp(`[ 	]--tab-${section}: #[0-9a-f]{6};`), `${section} ${mode}`);
  }
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  for (const section of ["journal", "thoughts", "memories", "wishlist"]) assert.ok(css.includes(`[data-section="${section}"] { --tab: var(--tab-${section}); }`), section);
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
