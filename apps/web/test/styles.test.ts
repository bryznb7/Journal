import assert from "node:assert/strict";
import { readdirSync, readFileSync as readRaw } from "node:fs";
const readFileSync = (path: Parameters<typeof readRaw>[0], encoding: "utf8") => readRaw(path, encoding).replace(/\r\n/g, "\n");
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("font aliases are defined where Next font variables exist", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const root = /^:root\s*\{([\s\S]*?)^\}/m.exec(css)?.[1] ?? "";
  const body = block(css, "body");
  assert.doesNotMatch(root, /--(?:reading|ui):/);
  assert.match(body, /--reading:\s*var\(--font-literata\)/);
  assert.match(body, /--ui:\s*var\(--font-figtree\)/);
});

test("text inputs keep their size, border and inherited font", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const input = block(css, "input");
  assert.match(input, /font:\s*inherit/);
  assert.match(input, /padding:\s*\.68rem\s+\.8rem/);
  assert.match(input, /border:\s*1px solid var\(--control\)/);
});

function block(css: string, selector: string): string {
  const match = new RegExp(`^[ \\t]*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "m").exec(css);
  assert.ok(match, `${selector} block exists`);
  const start = match.index;
  let depth = 0;
  for (let i = start + match[0].length - 1; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(start, i);
  }
  assert.fail(`${selector} block is never closed`);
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
};

const OLD_NAMES = ["--page", "--grid", "--surface", "--frame", "--surface-subtle", "--select", "--control-border", "--text", "--text-muted", "--accent", "--on-accent", "--accent-mark", "--tab-journal", "--tab-thoughts", "--tab-memories", "--tab-wishlist", "--ok", "--warn", "--bad", "--shadow", "--shadow-lg", "--radius-lg", "--heat-0", "--heat-1", "--heat-2", "--heat-3", "--heat-4"];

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

test("the Open Planner token names are gone from globals.css and every module", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const hits: string[] = [];
  for (const dir of ["app", "components", "features"]) {
    for (const rel of readdirSync(join(root, dir), { recursive: true }) as string[]) {
      const file = `${dir}/${rel.replaceAll("\\", "/")}`;
      if (!/\.(tsx|css)$/.test(file)) continue;
      const text = readFileSync(join(root, file), "utf8");
      for (const name of OLD_NAMES) if (new RegExp(`${name}(?![\\w-])`).test(text)) hits.push(`${file} ${name}`);
    }
  }
  assert.deepEqual(hits, []);
  assert.doesNotMatch(block(css, "body"), /background-image/, "the desk grid is gone");
});

test("globals.css keeps no screen styles that moved into modules", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  for (const prefix of ["dx-", "landing-", "public-", "account-", "settings-", "two-factor-", "review-", "year-", "life", "heat", "spread", "journal-", "paper", "thought-card", "thought-list", "thought-editor", "memory", "timeline", "wishlist-card", "daybook-auth-form", "legal-draft", "brand"]) {
    assert.doesNotMatch(css, new RegExp(`\\.${prefix}`), prefix);
  }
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

test("paper takes the light tokens in every theme, and the shell's chrome never prints", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const print = css.slice(css.indexOf("@media print {"));
  const declarations = (text: string) => text.split("\n").map((line) => line.trim()).filter((line) => /^(--[\w-]+|color-scheme):/.test(line)).sort();
  const light = declarations(block(css, ":root")).filter((line) => !line.startsWith("--radius"));
  assert.deepEqual(declarations(block(print, "[data-theme]")), light);
  assert.match(print, /\.skip-link, #status, \.toast \{ display: none; \}/);
  assert.match(css, /^@page \{\n\s+margin: 18mm 16mm 20mm;\n\s+@bottom-center \{ content: counter\(page\);/m);
  assert.match(css, /^@page :first \{\n\s+@bottom-center \{ content: none; \}/m);
  const shell = readFileSync(new URL("../components/app-shell.module.css", import.meta.url), "utf8");
  assert.match(shell.slice(shell.lastIndexOf("@media print {")), /\.sidebar,\s*\.topBar,\s*\.tabBar,\s*\.menu,\s*\.banner,\s*\.drafts \{\s*display: none;/);
  assert.match(readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8"), /<p role="status" className=\{`note \$\{styles\.drafts\}`\}>Unsaved writing/);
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
  const colour: Record<string, string> = { journal: "red", thoughts: "blue", memories: "amber", wishlist: "green" };
  for (const [section, token] of Object.entries(colour)) assert.ok(css.includes(`[data-section="${section}"] { --tab: var(--${token}); }`), section);
});

test("no var() refers to a removed token", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /var\(--(?:border|danger|sec|c-|t-)/);
});

test("journal footer sticks above the keyboard and the sign-up notice is styled", () => {
  const editor = readFileSync(new URL("../features/journal/day-editor.module.css", import.meta.url), "utf8");
  assert.match(editor, /^\.foot\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/m);
  assert.match(readFileSync(new URL("../features/account/auth-forms.module.css", import.meta.url), "utf8"), /\.notice\s*\{/);
  assert.ok(readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8").includes('interactiveWidget: "resizes-content"'));
});

test("every daily question fits one line of a 390px phone leaf", () => {
  const editor = readFileSync(new URL("../features/journal/day-editor.module.css", import.meta.url), "utf8");
  const phone = editor.slice(editor.indexOf("@media (max-width: 767px) {"));
  assert.match(phone, /\.questionText\s*\{\s*font-size:\s*\.96875rem;\s*line-height:\s*1\.625rem;\s*\}/);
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

test("left-aligned flex buttons set their own alignment, so the shared icon rule cannot centre them", () => {
  const roots = ["../app", "../components", "../features"].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));
  const hits: string[] = [];
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith(".css")) {
        for (const rule of readFileSync(path, "utf8").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          const body = rule[2];
          if (/display:\s*flex/.test(body) && /text-align:\s*left/.test(body) && !/justify-content:/.test(body)) hits.push(`${path}: ${rule[1].trim()}`);
        }
      }
    }
  };
  roots.forEach(visit);
  assert.deepEqual(hits, []);
});

test("a link-styled button spaces its icon like a button", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(block(css, ".button-link"), /gap:\s*6px/);
});

test("on a phone, an open thought keeps the New thought action and hides only the page title", () => {
  const css = readFileSync(new URL("../features/thoughts/thought-list.module.css", import.meta.url), "utf8");
  const phone = css.slice(css.indexOf("@media (max-width: 767px)"));
  assert.doesNotMatch(phone, /\.hasEditor \.head\s*\{/);
  assert.match(phone, /\.hasEditor \.head :global\(\.page-title\)\s*\{[^}]*clip-path:\s*inset\(50%\)/);
});

test("app text is at least 14px outside the calendar and week grids, and scales with the root text size", () => {
  const grids: Record<string, string[]> = { "year-page.module.css": [".initials", ".dayNum"], "journal-margin.module.css": [".initials"], "week-page.module.css": [".cellTop", ".todayMark"], "home-view.module.css": [".dayName", ".dayWords"], "life-page.module.css": [".axis", ".age"] };
  const small: string[] = [];
  const fixed: string[] = [];
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (!/features[\\/](landing|print)$/.test(path)) visit(path); }
      else if (entry.name.endsWith(".css")) {
        for (const rule of readFileSync(path, "utf8").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          const selectors = rule[1].trim().split(",").map((s) => s.trim());
          const where = `${entry.name}: ${rule[1].trim()}`;
          if (/(?:font-size|line-height):\s*[\d.]+px|font:\s*\d+ [\d.]+px/.test(rule[2]) && !/\.sizeSample/.test(rule[1])) fixed.push(where);
          const size = /font-size:\s*([\d.]+)rem|font:\s*\d+ ([\d.]+)rem/.exec(rule[2]);
          if (!size || Number(size[1] ?? size[2]) * 16 >= 14) continue;
          if ((grids[entry.name] ?? []).some((g) => selectors.some((s) => s === g || s.endsWith(` ${g}`)))) continue;
          small.push(where);
        }
      }
    }
  };
  ["../app", "../components", "../features"].forEach((dir) => visit(fileURLToPath(new URL(dir, import.meta.url))));
  assert.deepEqual(small, []);
  assert.deepEqual(fixed, []);
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /html\[data-text-size="large"\] \{ font-size: 115%; \}/);
  assert.match(css, /html\[data-text-size="largest"\] \{ font-size: 130%; \}/);
});
