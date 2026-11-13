import type { AppearanceMode, Settings } from "./types";

export function createAppearanceChoice(settings: Settings | null, mode: AppearanceMode) {
  if (!settings || settings.appearanceMode === mode) return null;
  const next: Settings = { ...settings, appearanceMode: mode };
  // The API requires accentColor in every settings write.
  return { next, body: { appearanceMode: mode, accentColor: next.accentColor } };
}

const PAGE_LIGHT = "#f7f5f0";
const PAGE_DARK = "#161616";

// The two theme-color tags in layout.tsx follow the OS scheme. For an explicit Light or Dark choice, put our own tag in
// front of them so the browser or app title bar follows the in-app Appearance instead (the first matching tag wins);
// Auto removes it. React manages layout.tsx's tags, so editing them would make it insert duplicates on hydration.
// Keep the colours in step with --page in globals.css, layout.tsx and theme-bootstrap.js.
export function applyThemeColor(mode: AppearanceMode, doc: Document = document) {
  doc.getElementById("daybook-theme-color")?.remove();
  if (mode === "system") return;
  const meta = doc.createElement("meta");
  meta.id = "daybook-theme-color";
  meta.name = "theme-color";
  meta.content = mode === "dark" ? PAGE_DARK : PAGE_LIGHT;
  // React adopts any head meta whose content, name, property, http-equiv and charset match one it renders, and crashes on the next navigation once we remove it. Browsers ignore this property.
  meta.setAttribute("property", "daybook-theme-color");
  doc.head.prepend(meta);
}

// Signed-out visitors have no settings API; same key and shape as applySettings and theme-bootstrap.js.
export function savePublicTheme(mode: AppearanceMode) {
  document.documentElement.dataset.theme = mode;
  applyThemeColor(mode);
  try {
    localStorage.setItem("daybook:theme", JSON.stringify({ appearanceMode: mode }));
  } catch {}
}
