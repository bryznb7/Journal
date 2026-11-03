import type { AppearanceMode, Settings } from "./types";

export function createAppearanceChoice(settings: Settings | null, mode: AppearanceMode) {
  if (!settings || settings.appearanceMode === mode) return null;
  const next: Settings = { ...settings, appearanceMode: mode };
  // The API requires accentColor in every settings write.
  return { next, body: { appearanceMode: mode, accentColor: next.accentColor } };
}

// Signed-out visitors have no settings API; same key and shape as applySettings and theme-bootstrap.js.
export function savePublicTheme(mode: AppearanceMode) {
  document.documentElement.dataset.theme = mode;
  try {
    localStorage.setItem("daybook:theme", JSON.stringify({ appearanceMode: mode }));
  } catch {}
}
