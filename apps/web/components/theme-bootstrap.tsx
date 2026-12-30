import { moveOldStorageScript } from "../lib/old-names";

export const themeBootstrap = `(() => {
  ${moveOldStorageScript}
  try {
    const saved = JSON.parse(localStorage.getItem("nowment:theme") ?? "null");
    if (["light", "dark", "system"].includes(saved?.appearanceMode)) {
      const mode = saved.appearanceMode;
      document.documentElement.dataset.theme = mode;
      if (mode !== "system") {
        const meta = document.createElement("meta");
        meta.id = "nowment-theme-color";
        meta.name = "theme-color";
        meta.content = mode === "dark" ? "#121417" : "#f3f4f6";
        meta.setAttribute("property", "nowment-theme-color");
        document.head.prepend(meta);
      }
    }
  } catch {}
  try {
    if (localStorage.getItem("nowment:sidebar-collapsed") === "1") document.documentElement.dataset.sidebar = "collapsed";
  } catch {}
  try {
    const size = localStorage.getItem("nowment:text-size");
    if (size === "large" || size === "largest") document.documentElement.dataset.textSize = size;
  } catch {}
})();`;

export function ThemeBootstrap({ nonce }: { nonce?: string }) {
  return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeBootstrap }} />;
}
