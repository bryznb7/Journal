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

function block(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} block exists`);
  return css.slice(start, css.indexOf("}", start));
}

const TOKENS: Record<string, [string, string]> = {
  "--ground": ["#f3f4f6", "#121417"],
  "--ground-2": ["#eceef1", "#181b1f"],
  "--leaf": ["#ffffff", "#1c1f24"],
  "--edge": ["#fbfbfc", "#191c20"],
  "--hairline": ["#e5e7eb", "#2c3038"],
  "--rule": ["#dcdfe4", "#2a2e35"],
  "--line": ["#c9cdd4", "#3d434d"],
  "--control": ["#7d8490", "#737b88"],
  "--ink": ["#1c1c1e", "#eceef1"],
  "--ink-2": ["#3d434d", "#c9ced6"],
  "--on-ink": ["#ffffff", "#121417"],
  "--muted": ["#5f6672", "#a3aab5"],
  "--faint": ["#9aa1ab", "#5c636e"],
  "--red": ["#d93a3f", "#f07174"],
  "--red-text": ["#b42a30", "#f58d90"],
  "--blue": ["#2a64cf", "#7aa7f5"],
  "--focus": ["#2a64cf", "#7aa7f5"],
  "--amber": ["#c98a12", "#e0a83a"],
  "--amber-text": ["#8a5a00", "#e3b25e"],
  "--green": ["#2f8a5f", "#4cb892"],
  "--green-text": ["#1f7552", "#6fcf9f"],
  "--heat-0": ["#e3e9ee", "#24303a"],
  "--heat-1": ["#fbd3c7", "#4d2f28"],
  "--heat-2": ["#f6a48d", "#7d3f30"],
  "--heat-3": ["#ee7a5c", "#b8553c"],
  "--heat-4": ["#d9573a", "#f07c62"],
};

const ALIASES: Record<string, string> = {
  "--page": "--ground",
  "--grid": "--hairline",
  "--surface": "--leaf",
  "--frame": "--ground-2",
  "--surface-subtle": "--ground",
  "--select": "--ground-2",
  "--control-border": "--control",
  "--text": "--ink",
  "--text-muted": "--muted",
  "--accent": "--ink",
  "--on-accent": "--on-ink",
  "--accent-mark": "--red",
  "--tab-journal": "--red",
  "--tab-thoughts": "--blue",
  "--tab-memories": "--amber",
  "--tab-wishlist": "--green",
  "--ok": "--green-text",
  "--warn": "--amber-text",
  "--bad": "--red-text",
  "--shadow": "--shadow-near",
  "--shadow-lg": "--shadow-far",
};

function themeBlocks(): Record<string, string> {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  return { light: block(css, ":root"), dark: block(css, '[data-theme="dark"]'), "system dark": block(css, '[data-theme="system"]') };
}

test("Day Leaf tokens match the spec in light, dark and system dark", () => {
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

test("the old token names alias the Day Leaf tokens once, in :root", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const blocks = themeBlocks();
  for (const [alias, token] of Object.entries(ALIASES)) {
    assert.match(blocks.light, new RegExp(`[ \t]${alias}: var\\(${token}\\);`), alias);
    for (const mode of ["dark", "system dark"]) assert.doesNotMatch(blocks[mode], new RegExp(`[ \t]${alias}:`), `${alias} ${mode}`);
  }
  assert.doesNotMatch(/^body\s*\{([^}]*)\}/m.exec(css)?.[1] ?? "", /background-image/, "the desk grid is gone");
});

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("colour pairs meet WCAG 2.2 AA in both themes", () => {
  for (const [mode, text] of Object.entries(themeBlocks())) {
    const hex = (name: string) => new RegExp(`[ \t]${name}: (#[0-9a-f]{6});`).exec(text)?.[1] ?? assert.fail(`${name} ${mode}`);
    const check = (fg: string, bg: string, min: number) => assert.ok(ratio(hex(fg), hex(bg)) >= min, `${fg} on ${bg} ${mode}: ${ratio(hex(fg), hex(bg)).toFixed(2)} < ${min}`);
    const grounds = ["--ground", "--ground-2", "--leaf"];
    for (const fg of ["--ink", "--ink-2", "--muted", "--red-text", "--blue", "--amber-text", "--green-text"]) for (const bg of grounds) check(fg, bg, 4.5);
    check("--on-ink", "--ink", 4.5);
    for (const fg of ["--focus", "--control", "--red", "--green"]) for (const bg of grounds) check(fg, bg, 3);
  }
});

test("the focus ring is 2px of the focus blue, offset 2px", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /^:focus-visible \{ outline: 2px solid var\(--focus\); outline-offset: 2px; \}/m);
});

test("the shared primitives are defined once in globals.css", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  for (const selector of [".primary, .primary:hover", ".secondary", ".plain", ".danger", ".field", ".leaf", ".leaf-perforated::before", ".leaf-stack::before, .leaf-stack::after", ".chip-button", "#status, .toast"]) {
    assert.match(css, new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{`, "m"), selector);
  }
  assert.match(css, /^\.leaf-perforated::before \{[^}]*radial-gradient/m);
});

test("each section's mark colour is a calendar colour", () => {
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
