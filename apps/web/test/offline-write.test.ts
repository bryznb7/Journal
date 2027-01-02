import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { forgetOfflineUser, OFFLINE_USER_KEY, rememberOfflineUser, restoredDraftState, signOutDevice } from "../lib/drafts";

const script = readFileSync(new URL("../public/offline.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");

class FakeElement {
  hidden = true;
  value = "";
  textContent = "";
  listeners: Record<string, () => void> = {};
  addEventListener(type: string, listener: () => void) { this.listeners[type] = listener; }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, String(value)); },
    removeItem: (key: string) => { data.delete(key); },
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i] ?? null,
  };
}

function runPage(storage: ReturnType<typeof memoryStorage>, { onLine = false, worker = true } = {}) {
  const elements: Record<string, FakeElement> = { "offline-write": new FakeElement(), "offline-text": new FakeElement(), "offline-status": new FakeElement(), "offline-open": new FakeElement() };
  const retry = new FakeElement();
  retry.textContent = "Try again";
  elements["offline-open"].textContent = "Save to my journal";
  const windowListeners: Record<string, (event?: object) => void> = {};
  const workerListeners: Record<string, (event: { data: unknown }) => void> = {};
  const serviceWorker = { addEventListener: (type: string, listener: (event: { data: unknown }) => void) => { workerListeners[type] = listener; } };
  const document = { activeElement: null as FakeElement | null, getElementById: (id: string) => elements[id], querySelector: (selector: string) => selector === "button" ? retry : null };
  const location = { reloads: 0, assigned: [] as string[], reload() { this.reloads++; }, assign(url: string) { this.assigned.push(url); } };
  const RealDate = Date;
  const FixedDate = class extends RealDate { constructor() { super(2026, 10, 25, 9, 30); } } as DateConstructor;
  vm.runInNewContext(script, {
    document,
    navigator: { onLine, ...(worker && { serviceWorker }) },
    window: { addEventListener: (type: string, listener: (event?: object) => void) => { const before = windowListeners[type]; windowListeners[type] = (event) => { before?.(event); listener(event); }; } },
    localStorage: storage,
    location,
    Date: FixedDate,
    String,
  });
  return { elements, retry, windowListeners, workerListeners, location, document };
}

const KEY = "nowment:42:journal:2026-11-25";

test("with no remembered account the offline page offers no writing", () => {
  const page = runPage(memoryStorage());
  assert.equal(page.elements["offline-write"].hidden, true);
  page.windowListeners.online();
  assert.equal(page.location.reloads, 1, "back online reloads as before");
});

test("a remembered account writes today's entry into its draft key without a base", () => {
  const storage = memoryStorage({ [OFFLINE_USER_KEY]: "42" });
  const page = runPage(storage);
  assert.equal(page.elements["offline-write"].hidden, false);
  page.elements["offline-text"].value = "Wrote this on the train.";
  page.elements["offline-text"].listeners.input();
  assert.equal(storage.getItem(KEY), "Wrote this on the train.");
  assert.equal(storage.getItem(`${KEY}:base`), null);
  assert.equal(page.elements["offline-status"].textContent, "Kept on this device.");
  page.windowListeners.online();
  assert.equal(page.location.reloads, 0);
  assert.equal(page.elements["offline-open"].hidden, false);
  page.elements["offline-open"].listeners.click();
  assert.deepEqual(page.location.assigned, ["/journal/2026-11-25"]);
  page.retry.listeners.click();
  assert.equal(page.location.reloads, 1, "Try again always reloads");
});

test("while the browser says online, writing always has a way into the journal", () => {
  const page = runPage(memoryStorage({ [OFFLINE_USER_KEY]: "42" }), { onLine: true });
  assert.equal(page.elements["offline-open"].hidden, true, "there is nothing to save yet");
  page.elements["offline-text"].value = "Wrote this on a stalled train.";
  page.elements["offline-text"].listeners.input();
  assert.equal(page.elements["offline-open"].hidden, false);
  page.elements["offline-text"].value = "";
  page.elements["offline-text"].listeners.input();
  assert.equal(page.elements["offline-open"].hidden, true);
  const again = runPage(memoryStorage({ [OFFLINE_USER_KEY]: "42", [KEY]: "Kept" }), { onLine: true });
  assert.equal(again.elements["offline-open"].hidden, false, "text from before the reload can be saved too");
  const offline = runPage(memoryStorage({ [OFFLINE_USER_KEY]: "42", [KEY]: "Kept" }));
  offline.elements["offline-text"].listeners.input();
  assert.equal(offline.elements["offline-open"].hidden, true, "with no connection at all there is nothing to try");
});

test("when the late answer arrives the app opens, unless the person is writing", () => {
  const idle = runPage(memoryStorage({ [OFFLINE_USER_KEY]: "42" }), { onLine: true });
  idle.workerListeners.message({ data: "something else" });
  assert.equal(idle.location.reloads, 0);
  idle.workerListeners.message({ data: "answered" });
  assert.equal(idle.location.reloads, 1);

  const typing = runPage(memoryStorage({ [OFFLINE_USER_KEY]: "42" }), { onLine: true });
  typing.elements["offline-text"].value = "Half a sent";
  typing.elements["offline-text"].listeners.input();
  typing.workerListeners.message({ data: "answered" });
  assert.equal(typing.location.reloads, 0);
  assert.equal(typing.elements["offline-open"].hidden, false);
  assert.equal(typing.elements["offline-status"].textContent, "Nowment can be reached again.");

  const about = runPage(memoryStorage({ [OFFLINE_USER_KEY]: "42" }), { onLine: true });
  about.document.activeElement = about.elements["offline-text"];
  about.workerListeners.message({ data: "answered" });
  assert.equal(about.location.reloads, 0, "the keyboard is open, so the page stays");
  assert.equal(about.elements["offline-open"].hidden, false);
});

test("both buttons say that they are trying, and a page the browser brings back does not", () => {
  const page = runPage(memoryStorage({ [OFFLINE_USER_KEY]: "42", [KEY]: "Kept" }), { onLine: true, worker: false });
  page.retry.listeners.click();
  assert.equal(page.retry.textContent, "Trying…");
  page.elements["offline-open"].listeners.click();
  assert.equal(page.elements["offline-open"].textContent, "Trying…");
  assert.deepEqual(page.location.assigned, ["/journal/2026-11-25"]);
  page.windowListeners.pagehide();
  assert.equal(page.retry.textContent, "Try again");
  assert.equal(page.elements["offline-open"].textContent, "Save to my journal");
});

test("text another tab keeps for the day is taken over until this page is written on", () => {
  const storage = memoryStorage({ [OFFLINE_USER_KEY]: "42" });
  const page = runPage(storage, { onLine: true });
  storage.setItem(KEY, "From the app");
  storage.setItem(`${KEY}:base`, "2026-11-25T08:00:00Z");
  page.windowListeners.storage({ key: KEY, newValue: "From the app" });
  assert.equal(page.elements["offline-text"].value, "From the app");
  assert.equal(page.elements["offline-open"].hidden, false);
  page.elements["offline-text"].value = "From the app, and more";
  page.elements["offline-text"].listeners.input();
  assert.equal(storage.getItem(`${KEY}:base`), "2026-11-25T08:00:00Z", "it continues the app's own draft");
});

test("text that did not grow from another tab's draft never takes its base, so the app asks", () => {
  const storage = memoryStorage({ [OFFLINE_USER_KEY]: "42" });
  const page = runPage(storage, { onLine: true });
  storage.setItem(KEY, "From the app");
  storage.setItem(`${KEY}:base`, "2026-11-25T08:00:00Z");
  page.elements["offline-text"].value = "Written here";
  page.elements["offline-text"].listeners.input();
  assert.equal(storage.getItem(KEY), "Written here");
  assert.equal(storage.getItem(`${KEY}:base`), null);
  assert.equal(restoredDraftState(storage.getItem(`${KEY}:base`), "2026-11-25T08:00:00Z", "Saved text"), "conflict");
});

test("text that another tab replaced is kept again when the page is left", () => {
  const storage = memoryStorage({ [OFFLINE_USER_KEY]: "42" });
  const page = runPage(storage, { onLine: true });
  page.elements["offline-text"].value = "Written here";
  page.elements["offline-text"].listeners.input();
  storage.setItem(KEY, "From the app");
  page.windowListeners.storage({ key: KEY, newValue: "From the app" });
  storage.removeItem(KEY);
  page.windowListeners.storage({ key: KEY, newValue: null });
  assert.equal(page.elements["offline-text"].value, "Written here");
  page.windowListeners.pagehide();
  assert.equal(storage.getItem(KEY), "Written here");
  assert.equal(storage.getItem(`${KEY}:base`), null);
});

test("text the app has taken into the journal is not kept a second time", () => {
  const storage = memoryStorage({ [OFFLINE_USER_KEY]: "42" });
  const page = runPage(storage, { onLine: true });
  page.elements["offline-text"].value = "Written here";
  page.elements["offline-text"].listeners.input();
  storage.removeItem(KEY);
  page.windowListeners.storage({ key: KEY, newValue: null });
  page.windowListeners.pagehide();
  assert.equal(storage.getItem(KEY), null);
});

test("after a sign-out in another tab nothing more is written to the device", () => {
  const storage = memoryStorage({ [OFFLINE_USER_KEY]: "42" });
  const page = runPage(storage, { onLine: true });
  page.elements["offline-text"].value = "Written here";
  page.elements["offline-text"].listeners.input();
  storage.removeItem(KEY);
  storage.removeItem(OFFLINE_USER_KEY);
  page.elements["offline-text"].value = "Written here and on";
  page.elements["offline-text"].listeners.input();
  page.windowListeners.pagehide();
  assert.equal(storage.getItem(KEY), null);
  assert.match(page.elements["offline-status"].textContent, /Copy it somewhere safe/);
});

test("an existing draft is continued, and clearing keeps a draft the app made", () => {
  const storage = memoryStorage({ [OFFLINE_USER_KEY]: "42", [KEY]: "from the app", [`${KEY}:base`]: "2026-11-25T08:00:00Z" });
  const page = runPage(storage);
  assert.equal(page.elements["offline-text"].value, "from the app");
  page.elements["offline-text"].value = "";
  page.elements["offline-text"].listeners.input();
  assert.equal(storage.getItem(KEY), "");
  assert.equal(storage.getItem(`${KEY}:base`), "2026-11-25T08:00:00Z");
});

test("clearing a draft this page started removes it", () => {
  const storage = memoryStorage({ [OFFLINE_USER_KEY]: "42" });
  const page = runPage(storage);
  page.elements["offline-text"].value = "x";
  page.elements["offline-text"].listeners.input();
  page.elements["offline-text"].value = "  ";
  page.elements["offline-text"].listeners.input();
  assert.equal(storage.getItem(KEY), null);
});

test("a malformed remembered id is ignored", () => {
  for (const id of ["", "abc", "42:journal", "../x"]) {
    const page = runPage(memoryStorage({ [OFFLINE_USER_KEY]: id }));
    assert.equal(page.elements["offline-write"].hidden, true, id);
  }
});

test("a draft with no base resumes only onto a blank day", () => {
  assert.equal(restoredDraftState(null, null, ""), "resume");
  assert.equal(restoredDraftState(null, "2026-11-25T08:00:00Z", " \n"), "resume");
  assert.equal(restoredDraftState(null, "2026-11-25T08:00:00Z", "Saved text"), "conflict");
  assert.equal(restoredDraftState(null, null), "conflict", "callers that do not pass the server text keep the old rule");
  assert.equal(restoredDraftState("2026-11-25T08:00:00Z", "2026-11-25T08:00:00Z", "Saved text"), "resume");
  assert.equal(restoredDraftState("old", "2026-11-25T08:00:00Z", ""), "conflict", "a draft from the app keeps its base check");
});

test("the remembered account is only a numeric id and goes at sign-out", async () => {
  const storage = memoryStorage();
  rememberOfflineUser(storage, "42");
  assert.equal(storage.getItem(OFFLINE_USER_KEY), "42");
  rememberOfflineUser(storage, "not-a-number");
  assert.equal(storage.getItem(OFFLINE_USER_KEY), "42");
  forgetOfflineUser(storage);
  assert.equal(storage.getItem(OFFLINE_USER_KEY), null);
  rememberOfflineUser(storage, "42");
  await signOutDevice(async () => new Response(null, { status: 204 }), storage, "42");
  assert.equal(storage.getItem(OFFLINE_USER_KEY), null);
});

test("offline.js and lib/drafts.ts agree on the keys, and the page wires them up", () => {
  assert.ok(script.includes(`"${OFFLINE_USER_KEY}"`));
  assert.ok(script.includes("`nowment:${user}:journal:${today}`"));
  for (const id of ["offline-write", "offline-text", "offline-status", "offline-open"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.indexOf("Try again") < html.indexOf('id="offline-open"'), "Try again stays the first button");
  const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /rememberOfflineUser\(localStorage, signedIn\.id\)/);
  const account = readFileSync(new URL("../features/account/account-page.tsx", import.meta.url), "utf8");
  assert.match(account, /forgetOfflineUser\(localStorage\)/);
  const journal = readFileSync(new URL("../features/journal/day-editor.tsx", import.meta.url), "utf8");
  assert.match(journal, /restoredDraftState\(localStorage\.getItem\(`\$\{draftKey\}:base`\), entry\.updatedAt, entry\.content\)/);
  assert.match(journal, /onAppend=/);
});
