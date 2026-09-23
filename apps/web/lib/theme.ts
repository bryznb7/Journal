import type { Settings } from "./types";

export function createAppearanceUpdate(settings: Settings | null, prefersDark: boolean) {
  if (!settings) return null;
  const visibleMode = settings.appearanceMode === "system"
    ? (prefersDark ? "dark" : "light")
    : settings.appearanceMode;
  const next: Settings = { ...settings, appearanceMode: visibleMode === "dark" ? "light" : "dark" };
  return {
    next,
    body: { appearanceMode: next.appearanceMode, accentColor: next.accentColor }
  };
}
