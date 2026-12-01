(() => {
  try {
    const saved = JSON.parse(localStorage.getItem("daybook:theme") ?? "null");
    if (["light", "dark", "system"].includes(saved?.appearanceMode)) {
      const mode = saved.appearanceMode;
      document.documentElement.dataset.theme = mode;
      // Same tag as applyThemeColor in lib/theme.ts: ahead of layout.tsx's OS-based pair, so it wins for Light or Dark.
      if (mode !== "system") {
        const meta = document.createElement("meta");
        meta.id = "daybook-theme-color";
        meta.name = "theme-color";
        meta.content = mode === "dark" ? "#12181d" : "#e9eef2";
        // Stops React adopting this tag as one of its own; see applyThemeColor.
        meta.setAttribute("property", "daybook-theme-color");
        document.head.prepend(meta);
      }
    }
  } catch {}
})();
