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
  doc.getElementById("nowment-theme-color")?.remove();
  if (mode === "system") return;
  const meta = doc.createElement("meta");
  meta.id = "nowment-theme-color";
  meta.name = "theme-color";
  meta.content = mode === "dark" ? PAGE_DARK : PAGE_LIGHT;
  meta.setAttribute("property", "nowment-theme-color");
  doc.head.prepend(meta);
}

const THEME_KEY = "nowment:theme";
const modes: AppearanceMode[] = ["light", "dark", "system"];
export const THEME_SAVE_WAIT_MS = 60_000;
export type ThemeMark = { appearanceMode: AppearanceMode; at: number };

function readTheme(storage: Pick<Storage, "getItem">) {
  try { return JSON.parse(storage.getItem(THEME_KEY) ?? "null"); } catch { return null; }
}

export function rememberTheme(storage: Pick<Storage, "setItem">, mode: AppearanceMode, saving?: { userId: string; at: number }) {
  storage.setItem(THEME_KEY, JSON.stringify({ appearanceMode: mode, saving }));
}

export function forgetThemeSaver(storage: Pick<Storage, "getItem" | "setItem">) {
  const stored = readTheme(storage);
  if (stored?.saving) rememberTheme(storage, stored.appearanceMode);
}

export function themeStillSaving(storage: Pick<Storage, "getItem">, userId: string, now = Date.now()): ThemeMark | null {
  const stored = readTheme(storage);
  if (stored?.saving?.userId !== userId || !modes.includes(stored.appearanceMode)) return null;
  const age = now - stored.saving.at;
  return age >= 0 && age < THEME_SAVE_WAIT_MS ? { appearanceMode: stored.appearanceMode, at: stored.saving.at } : null;
}

export function savePublicTheme(mode: AppearanceMode) {
  document.documentElement.dataset.theme = mode;
  applyThemeColor(mode);
  try { rememberTheme(localStorage, mode); } catch {}
}
