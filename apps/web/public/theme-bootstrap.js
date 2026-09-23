(() => {
  try {
    const saved = JSON.parse(localStorage.getItem("daybook:theme") ?? "null");
    if (["light", "dark", "system"].includes(saved?.appearanceMode)) {
      document.documentElement.dataset.theme = saved.appearanceMode;
    }
    if (["green", "blue", "plum", "terracotta", "gold"].includes(saved?.accentColor)) {
      document.documentElement.dataset.accent = saved.accentColor;
    }
  } catch {}
})();
