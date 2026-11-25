// The offline page. With a signed-in account remembered on this device (daybook:offline-user, set by the app shell),
// it also lets that account write today's entry into its normal draft key, daybook:<id>:journal:<YYYY-MM-DD>,
// with no :base, so the journal page saves it onto a blank day or asks first (lib/drafts.ts restoredDraftState).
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

// Back online: reload, unless the person is writing here, then offer to carry the text into the journal.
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
      // Clearing a draft this page started leaves nothing behind; one with a :base came from the app and is kept as it is.
      if (!text.value.trim() && localStorage.getItem(`${key}:base`) === null) localStorage.removeItem(key);
      else localStorage.setItem(key, text.value);
      status.textContent = "Kept on this device.";
    } catch {
      status.textContent = "This browser can't keep text right now. Copy it somewhere safe.";
    }
  });
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a static page outside Next: a full load is the only way in
  open.addEventListener("click", () => location.assign(`/journal/${today}`));
}
