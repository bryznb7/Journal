import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createAppearanceChoice } from "../lib/theme";
import type { Settings } from "../lib/types";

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
