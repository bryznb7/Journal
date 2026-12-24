import type { AppearanceMode, Settings } from "./types";

export function appearanceBody({ appearanceMode, accentColor }: Settings) {
  return { appearanceMode, accentColor };
}

export function createAppearanceChoice(settings: Settings | null, mode: AppearanceMode) {
  if (!settings || settings.appearanceMode === mode) return null;
  const next: Settings = { ...settings, appearanceMode: mode };
  return { next, body: appearanceBody(next) };
}

const PAGE_LIGHT = "#f3f4f6";
const PAGE_DARK = "#121417";

export function applyThemeColor(mode: AppearanceMode, doc: Document = document) {
  doc.getElementById("daybook-theme-color")?.remove();
  if (mode === "system") return;
  const meta = doc.createElement("meta");
  meta.id = "daybook-theme-color";
  meta.name = "theme-color";
  meta.content = mode === "dark" ? PAGE_DARK : PAGE_LIGHT;
  meta.setAttribute("property", "daybook-theme-color");
  doc.head.prepend(meta);
}

const THEME_KEY = "daybook:theme";
const modes: AppearanceMode[] = ["light", "dark", "system"];
export const THEME_SAVE_WAIT_MS = 60_000;

export function rememberTheme(storage: Pick<Storage, "setItem">, mode: AppearanceMode, saving?: { userId: string; at: number }) {
  storage.setItem(THEME_KEY, JSON.stringify({ appearanceMode: mode, saving }));
}

export function forgetThemeSaver(storage: Pick<Storage, "getItem" | "setItem">) {
  try {
    const stored = JSON.parse(storage.getItem(THEME_KEY) ?? "null");
    if (stored?.saving) rememberTheme(storage, stored.appearanceMode);
  } catch {}
}

export function themeStillSaving(storage: Pick<Storage, "getItem">, userId: string, now = Date.now()): AppearanceMode | null {
  try {
    const stored = JSON.parse(storage.getItem(THEME_KEY) ?? "null");
    const age = now - stored.saving.at;
    return stored.saving.userId === userId && age >= 0 && age < THEME_SAVE_WAIT_MS && modes.includes(stored.appearanceMode) ? stored.appearanceMode : null;
  } catch { return null; }
}

export function savePublicTheme(mode: AppearanceMode) {
  document.documentElement.dataset.theme = mode;
  applyThemeColor(mode);
  try { rememberTheme(localStorage, mode); } catch {}
}
