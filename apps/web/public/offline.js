let writing = false;
const panel = document.getElementById("offline-write");
const text = document.getElementById("offline-text");
const status = document.getElementById("offline-status");
const open = document.getElementById("offline-open");
const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
let user = null;
try { const id = localStorage.getItem("daybook:offline-user"); if (/^\d+$/.test(id ?? "")) user = id; } catch {}
const key = user && `daybook:${user}:journal:${today}`;

const reload = () => {
  if (writing) { open.hidden = false; status.textContent = "You're back online."; return; }
  location.reload();
};
document.querySelector("button").addEventListener("click", () => location.reload());
window.addEventListener("online", reload);

if (key) {
  panel.hidden = false;
  try { text.value = localStorage.getItem(key) ?? ""; } catch {}
  text.addEventListener("input", () => {
    writing = true;
    try {
      if (!text.value.trim() && localStorage.getItem(`${key}:base`) === null) localStorage.removeItem(key);
      else localStorage.setItem(key, text.value);
      status.textContent = "Kept on this device.";
    } catch {
      status.textContent = "This browser can't keep text right now. Copy it somewhere safe.";
    }
  });
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  open.addEventListener("click", () => location.assign(`/journal/${today}`));
}
