import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ThemeBootstrap, themeBootstrap } from "../components/theme-bootstrap";
import { applyThemeColor, createAppearanceChoice } from "../lib/theme";
import type { Settings } from "../lib/types";

test("applyThemeColor keeps one leading theme-color tag for Light or Dark and removes it for System", () => {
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
  assert.deepEqual(head.map((meta) => [meta.id, meta.name, meta.content]), [["daybook-theme-color", "theme-color", "#121417"]]);
  assert.equal(head[0].attrs.property, "daybook-theme-color");
  applyThemeColor("light", doc);
  assert.deepEqual(head.map((meta) => meta.content), ["#f3f4f6"]);
  applyThemeColor("system", doc);
  assert.deepEqual(head, []);
});

function runBootstrap(stored: string | null | Error) {
  const root = { dataset: {} as DOMStringMap };
  const head: Record<string, string>[] = [];
  const getItem = (key: string) => {
    if (stored instanceof Error) throw stored;
    return key === "daybook:theme" ? stored : null;
  };
  const createElement = () => {
    const meta: Record<string, string> & { setAttribute?(name: string, value: string): void } = {};
    meta.setAttribute = (name: string, value: string) => { meta[name] = value; };
    return meta;
  };
  runInNewContext(themeBootstrap, { localStorage: { getItem }, document: { documentElement: root, head: { prepend: (meta: Record<string, string>) => head.unshift(meta) }, createElement }, JSON });
  return { theme: root.dataset.theme, head: head.map(({ id, name, content, property }) => ({ id, name, content, property })) };
}

test("the bootstrap applies a stored Light or Dark choice with one marked theme-color tag, and System with none", () => {
  const tag = (content: string) => ({ id: "daybook-theme-color", name: "theme-color", content, property: "daybook-theme-color" });
  assert.deepEqual(runBootstrap(JSON.stringify({ appearanceMode: "dark" })), { theme: "dark", head: [tag("#121417")] });
  assert.deepEqual(runBootstrap(JSON.stringify({ appearanceMode: "light" })), { theme: "light", head: [tag("#f3f4f6")] });
  assert.deepEqual(runBootstrap(JSON.stringify({ appearanceMode: "system" })), { theme: "system", head: [] });
  for (const stored of [null, "{broken", JSON.stringify({ appearanceMode: "sepia" }), new Error("blocked")]) {
    assert.deepEqual(runBootstrap(stored), { theme: undefined, head: [] }, String(stored));
  }
});

test("title-bar colours match --ground across css, layout, bootstrap, theme, manifest and offline page", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const css = read("../app/globals.css");
  const files = { layout: read("../app/layout.tsx"), bootstrap: themeBootstrap, theme: read("../lib/theme.ts"), offline: read("../public/offline.html") };
  const manifest = read("../app/manifest.ts");
  for (const colour of ["#f3f4f6", "#121417"]) {
    assert.ok(css.includes(`--ground: ${colour}`), `--ground ${colour}`);
    for (const [name, text] of Object.entries(files)) assert.ok(text.includes(colour), `${name} ${colour}`);
  }
  assert.match(manifest, /background_color: "#f3f4f6"/);
  assert.match(manifest, /theme_color: "#f3f4f6"/);
  for (const [name, text] of Object.entries({ css, manifest, ...files })) {
    for (const old of ["#f7f7f5", "#171716", "#e9eef2", "#12181d"]) assert.ok(!text.includes(old), `${name} still has ${old}`);
  }
  assert.ok(files.offline.includes("--hairline:") && !files.offline.includes("--border:"), "offline page uses --hairline");
});

test("appearance choice waits for loaded settings, skips an unchanged mode and omits birth date", () => {
  const settings: Settings = { appearanceMode: "system", accentColor: "plum", birthDate: "1990-04-12" };
  assert.equal(createAppearanceChoice(null, "dark"), null);
  assert.equal(createAppearanceChoice(settings, "system"), null);
  assert.deepEqual(createAppearanceChoice(settings, "dark"), {
    next: { appearanceMode: "dark", accentColor: "plum", birthDate: "1990-04-12" },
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

test("the theme bootstrap is a plain blocking nonced inline script in the root layout's head, not next/script", () => {
  assert.equal(renderToStaticMarkup(createElement(ThemeBootstrap, { nonce: "n0nce" })), `<script nonce="n0nce">${themeBootstrap}</script>`);
  const src = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.ok(!/from "next\/script"|<Script\b/.test(src), "next/script defers the bootstrap past DOMContentLoaded");
  const head = src.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? "";
  assert.equal(head.trim(), "<ThemeBootstrap nonce={nonce} />");
});
