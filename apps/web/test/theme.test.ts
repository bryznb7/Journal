import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createAppearanceUpdate } from "../lib/theme";
import type { Settings } from "../lib/types";

test("appearance updates wait for loaded settings and omit birth date", () => {
  const settings: Settings = { appearanceMode: "light", accentColor: "plum", birthDate: "1990-04-12" };
  assert.equal(createAppearanceUpdate(null, false), null);
  const update = createAppearanceUpdate(settings, false);
  assert.deepEqual(update, {
    next: { appearanceMode: "dark", accentColor: "plum", birthDate: "1990-04-12" },
    body: { appearanceMode: "dark", accentColor: "plum" }
  });
});

test("shell keeps theme writes disabled through pending or failed initial load", () => {
  const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /\[settingsLoaded, setSettingsLoaded\] = useState\(false\)/);
  assert.match(shell, /disabled=\{savingTheme \|\| !settingsLoaded \|\| settingsLocked\}/);
  assert.match(shell, /createAppearanceUpdate\(settingsLoaded \? previous : null,/);
  assert.match(shell, /settingsWriter\.accept\(value, version\)/);
  assert.match(shell, /settingsWriter\.update\(\{ appearanceMode: update\.next\.appearanceMode \}/);
  assert.match(shell, /onError: \(error\) => \{ if \(identity\.getUserId\(\)\) setStatus\(error\.message, "error"\)/);
  assert.match(shell, /body: JSON\.stringify\(update\.body\)/);
});
