import type { AppearanceMode, Settings } from "./types";

export function createAppearanceChoice(settings: Settings | null, mode: AppearanceMode) {
  if (!settings || settings.appearanceMode === mode) return null;
  const next: Settings = { ...settings, appearanceMode: mode };
  return { next, body: { appearanceMode: mode, accentColor: next.accentColor } };
}

const PAGE_LIGHT = "#f7f5f0";
const PAGE_DARK = "#161616";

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

export function savePublicTheme(mode: AppearanceMode) {
  document.documentElement.dataset.theme = mode;
  applyThemeColor(mode);
  try {
    localStorage.setItem("daybook:theme", JSON.stringify({ appearanceMode: mode }));
  } catch {}
}
