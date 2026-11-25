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

// Runs offline.js on 2026-11-25 local time with fake elements, storage and location.
function runPage(storage: ReturnType<typeof memoryStorage>) {
  const elements: Record<string, FakeElement> = { "offline-write": new FakeElement(), "offline-text": new FakeElement(), "offline-status": new FakeElement(), "offline-open": new FakeElement() };
  const retry = new FakeElement();
  const windowListeners: Record<string, () => void> = {};
  const location = { reloads: 0, assigned: [] as string[], reload() { this.reloads++; }, assign(url: string) { this.assigned.push(url); } };
  const RealDate = Date;
  const FixedDate = class extends RealDate { constructor() { super(2026, 10, 25, 9, 30); } } as DateConstructor;
  vm.runInNewContext(script, {
    document: { getElementById: (id: string) => elements[id], querySelector: (selector: string) => selector === "button" ? retry : null },
    window: { addEventListener: (type: string, listener: () => void) => { windowListeners[type] = listener; } },
    localStorage: storage,
    location,
    Date: FixedDate,
    String,
  });
  return { elements, retry, windowListeners, location };
}

const KEY = "daybook:42:journal:2026-11-25";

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
  // Back online while writing: no reload under the person's fingers, a button to carry the text over instead.
  page.windowListeners.online();
  assert.equal(page.location.reloads, 0);
  assert.equal(page.elements["offline-open"].hidden, false);
  page.elements["offline-open"].listeners.click();
  assert.deepEqual(page.location.assigned, ["/journal/2026-11-25"]);
  page.retry.listeners.click();
  assert.equal(page.location.reloads, 1, "Try again always reloads");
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
  assert.ok(script.includes("`daybook:${user}:journal:${today}`"));
  for (const id of ["offline-write", "offline-text", "offline-status", "offline-open"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.indexOf("Try again") < html.indexOf('id="offline-open"'), "Try again stays the first button");
  const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /rememberOfflineUser\(localStorage, signedIn\.id\)/);
  const account = readFileSync(new URL("../features/account/account-page.tsx", import.meta.url), "utf8");
  assert.match(account, /forgetOfflineUser\(localStorage\)/);
  const journal = readFileSync(new URL("../features/journal/journal-page.tsx", import.meta.url), "utf8");
  assert.match(journal, /restoredDraftState\(localStorage\.getItem\(`\$\{draftKey\}:base`\), entry\.updatedAt, entry\.content\)/);
  assert.match(journal, /onAppend=/);
});
