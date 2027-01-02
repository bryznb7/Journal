let writing = false;
let kept = null;
let replaced = false;
const panel = document.getElementById("offline-write");
const text = document.getElementById("offline-text");
const status = document.getElementById("offline-status");
const open = document.getElementById("offline-open");
const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
let user = null;
try { const id = localStorage.getItem("nowment:offline-user"); if (/^\d+$/.test(id ?? "")) user = id; } catch {}
const key = user && `nowment:${user}:journal:${today}`;
const fullPageLoad = (path) => location.assign(path);

const comeBack = (message) => {
  if (writing || document.activeElement === text) { open.hidden = false; status.textContent = message; return; }
  location.reload();
};
const reload = () => comeBack("You're back online.");
const tryWith = (button, load) => {
  const label = button.textContent;
  button.addEventListener("click", () => { button.textContent = "Trying…"; load(); });
  window.addEventListener("pagehide", () => { button.textContent = label; });
};
tryWith(document.querySelector("button"), () => location.reload());
window.addEventListener("online", reload);
navigator.serviceWorker?.addEventListener("message", (event) => { if (event.data === "answered") comeBack("Nowment can be reached again."); });

if (key) {
  const offerSave = () => { open.hidden = !navigator.onLine || !text.value.trim(); };
  panel.hidden = false;
  const show = (stored) => { kept = stored; text.value = stored ?? ""; offerSave(); };
  try { show(localStorage.getItem(key)); } catch {}
  const keep = () => {
    if (localStorage.getItem("nowment:offline-user") !== user) throw new Error("signed out");
    if (localStorage.getItem(key) !== kept) localStorage.removeItem(`${key}:base`);
    kept = !text.value.trim() && localStorage.getItem(`${key}:base`) === null ? null : text.value;
    if (kept === null) localStorage.removeItem(key);
    else localStorage.setItem(key, kept);
    replaced = false;
  };
  text.addEventListener("input", () => {
    writing = true;
    offerSave();
    try {
      keep();
      status.textContent = "Kept on this device.";
    } catch {
      status.textContent = "This browser can't keep text right now. Copy it somewhere safe.";
    }
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== key) return;
    if (!writing) show(event.newValue);
    else if (event.newValue !== null && event.newValue !== text.value) replaced = true;
  });
  window.addEventListener("pagehide", () => { try { if (replaced) keep(); } catch {} });
  tryWith(open, () => fullPageLoad(`/journal/${today}`));
}
