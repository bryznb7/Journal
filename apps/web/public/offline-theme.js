for (const area of ["localStorage", "sessionStorage"]) {
  try {
    const storage = globalThis[area];
    const renamed = (key) => "nowment:" + key.slice("daybook:".length);
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key) => key?.startsWith("daybook:"));
    const draftOf = (key) => /^(daybook:[^:]+:(?:journal|thought):[^:]+)(?::base|:created)?$/.exec(key)?.[1];
    for (const name of new Set(keys.map((key) => draftOf(key) ?? key))) {
      const group = draftOf(name) ? [name, name + ":base", name + ":created"] : [name];
      const taken = group.some((key) => storage.getItem(renamed(key)) !== null);
      if (taken && draftOf(name)) continue;
      const held = taken ? [] : group.filter((key) => storage.getItem(key) !== null);
      try {
        for (const key of held) storage.setItem(renamed(key), storage.getItem(key));
      } catch {
        for (const key of held) storage.removeItem(renamed(key));
        continue;
      }
      for (const key of group) storage.removeItem(key);
    }
  } catch {}
}
try { const t = JSON.parse(localStorage.getItem("nowment:theme") ?? "null"); if (["light", "dark", "system"].includes(t?.appearanceMode)) document.documentElement.dataset.theme = t.appearanceMode; } catch {}
