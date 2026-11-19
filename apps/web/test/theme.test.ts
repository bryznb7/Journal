import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyThemeColor, createAppearanceChoice } from "../lib/theme";
import type { Settings } from "../lib/types";

test("applyThemeColor keeps one leading theme-color tag for Light or Dark and removes it for Auto", () => {
  const head: { id: string; name: string; content: string; attrs: Record<string, string>; setAttribute(k: string, v: string): void; remove(): void }[] = [];
  const doc = {
    head: { prepend: (meta: (typeof head)[number]) => { head.unshift(meta); } },
    getElementById: (id: string) => head.find((meta) => meta.id === id) ?? null,
    createElement: () => ({
      id: "", name: "", content: "", attrs: {} as Record<string, string>,
      setAttribute(k: string, v: string) { this.attrs[k] = v; },
      remove() { head.splice(head.indexOf(this), 1); }
    })
  } as unknown as Document;
  applyThemeColor("dark", doc);
  assert.deepEqual(head.map((meta) => [meta.id, meta.name, meta.content]), [["daybook-theme-color", "theme-color", "#161616"]]);
  // React adopts a head meta whose content, name, property, http-equiv and charset match one it renders, then crashes when we remove it.
  assert.equal(head[0].attrs.property, "daybook-theme-color");
  applyThemeColor("light", doc);
  assert.deepEqual(head.map((meta) => meta.content), ["#f7f5f0"]);
  applyThemeColor("system", doc);
  assert.deepEqual(head, []);
});

test("the bootstrap script marks its theme-color tag so React cannot adopt it", () => {
  const bootstrap = readFileSync(new URL("../public/theme-bootstrap.js", import.meta.url), "utf8");
  assert.match(bootstrap, /meta\.setAttribute\("property", "daybook-theme-color"\)/);
});

test("title-bar colours match --page across css, layout, bootstrap, theme, manifest and offline page", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const css = read("../app/globals.css");
  const files = { layout: read("../app/layout.tsx"), bootstrap: read("../public/theme-bootstrap.js"), theme: read("../lib/theme.ts"), offline: read("../public/offline.html") };
  const manifest = read("../app/manifest.ts");
  for (const colour of ["#f7f5f0", "#161616"]) {
    assert.ok(css.includes(`--page: ${colour}`), `--page ${colour}`);
    for (const [name, text] of Object.entries(files)) assert.ok(text.includes(colour), `${name} ${colour}`);
  }
  assert.match(manifest, /background_color: "#f7f5f0"/);
  assert.match(manifest, /theme_color: "#f7f5f0"/);
  for (const [name, text] of Object.entries({ css, manifest, ...files })) {
    for (const old of ["#f7f7f5", "#171716"]) assert.ok(!text.includes(old), `${name} still has ${old}`);
  }
  assert.ok(files.offline.includes("--hairline:") && !files.offline.includes("--border:"), "offline page uses --hairline");
});

test("appearance choice waits for loaded settings, skips an unchanged mode and omits birth date", () => {
  const settings: Settings = { appearanceMode: "system", accentColor: "plum", birthDate: "1990-04-12" };
  assert.equal(createAppearanceChoice(null, "dark"), null);
  assert.equal(createAppearanceChoice(settings, "system"), null);
  assert.deepEqual(createAppearanceChoice(settings, "dark"), {
    next: { appearanceMode: "dark", accentColor: "plum", birthDate: "1990-04-12" },
    // The API requires accentColor in every settings write.
    body: { appearanceMode: "dark", accentColor: "plum" }
  });
});

test("shell keeps theme writes disabled through pending or failed initial load", () => {
  const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /\[settingsLoaded, setSettingsLoaded\] = useState\(false\)/);
  assert.match(shell, /const themeDisabled = savingTheme \|\| !settingsLoaded \|\| settingsLocked/);
  assert.match(shell, /disabled=\{themeDisabled\}/);
  assert.match(shell, /createAppearanceChoice\(settingsLoaded \? previous : null, mode\)/);
  assert.match(shell, /settingsWriter\.accept\(value, version\)/);
  assert.match(shell, /settingsWriter\.update\(\{ appearanceMode: choice\.next\.appearanceMode \}/);
  assert.match(shell, /onError: \(error\) => \{ if \(identity\.getUserId\(\)\) setStatus\(error\.message, "error"\)/);
  assert.match(shell, /body: JSON\.stringify\(choice\.body\)/);
});

test("root layout loads theme-bootstrap.js as a plain blocking nonced script in head, not next/script", () => {
  const src = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.ok(!/from "next\/script"|<Script\b/.test(src), "next/script defers the bootstrap past DOMContentLoaded");
  const head = src.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? "";
  const tag = head.match(/<script\b[^>]*>/)?.[0] ?? "";
  assert.match(tag, /src="\/theme-bootstrap\.js"/);
  assert.match(tag, /nonce=\{nonce\}/);
  assert.doesNotMatch(tag, /\b(async|defer)\b/);
});
