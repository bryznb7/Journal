import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyThemeColor, createAppearanceChoice } from "../lib/theme";
import type { Settings } from "../lib/types";

test("applyThemeColor keeps one leading theme-color tag for Light or Dark and removes it for Auto", () => {
  const head: { id: string; name: string; content: string; remove(): void }[] = [];
  const doc = {
    head: { prepend: (meta: (typeof head)[number]) => { head.unshift(meta); } },
    getElementById: (id: string) => head.find((meta) => meta.id === id) ?? null,
    createElement: () => ({ id: "", name: "", content: "", remove() { head.splice(head.indexOf(this), 1); } })
  } as unknown as Document;
  applyThemeColor("dark", doc);
  assert.deepEqual(head.map((meta) => [meta.id, meta.name, meta.content]), [["daybook-theme-color", "theme-color", "#171716"]]);
  applyThemeColor("light", doc);
  assert.deepEqual(head.map((meta) => meta.content), ["#f7f7f5"]);
  applyThemeColor("system", doc);
  assert.deepEqual(head, []);
});

test("title-bar colours match --page, the layout viewport and the bootstrap script", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const css = read("../app/globals.css");
  const layout = read("../app/layout.tsx");
  const bootstrap = read("../public/theme-bootstrap.js");
  for (const colour of ["#f7f7f5", "#171716"]) {
    assert.ok(css.includes(`--page: ${colour}`), `--page ${colour}`);
    assert.ok(layout.includes(colour), `layout ${colour}`);
    assert.ok(bootstrap.includes(colour), `bootstrap ${colour}`);
  }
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
