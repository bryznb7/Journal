(() => {
  try {
    const saved = JSON.parse(localStorage.getItem("daybook:theme") ?? "null");
    if (["light", "dark", "system"].includes(saved?.appearanceMode)) {
      document.documentElement.dataset.theme = saved.appearanceMode;
    }
  } catch {}
})();
