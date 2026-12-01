(() => {
  try {
    const saved = JSON.parse(localStorage.getItem("daybook:theme") ?? "null");
    if (["light", "dark", "system"].includes(saved?.appearanceMode)) {
      const mode = saved.appearanceMode;
      document.documentElement.dataset.theme = mode;
      if (mode !== "system") {
        const meta = document.createElement("meta");
        meta.id = "daybook-theme-color";
        meta.name = "theme-color";
        meta.content = mode === "dark" ? "#161616" : "#f7f5f0";
        meta.setAttribute("property", "daybook-theme-color");
        document.head.prepend(meta);
      }
    }
  } catch {}
})();
