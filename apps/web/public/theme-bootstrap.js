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
        meta.content = mode === "dark" ? "#171716" : "#f7f7f5";
        document.head.prepend(meta);
      }
    }
  } catch {}
})();
