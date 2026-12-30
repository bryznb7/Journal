import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { runInThisContext } from "node:vm";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ShellContext, type NowmentContext } from "../components/app-shell";
import { ThoughtEditorPage } from "../features/thoughts/thought-editor-page";
import { pendingDraftLinks, userDraftKeys } from "../lib/drafts";
import { moveOldStorageScript, oldDraftPrefixes } from "../lib/old-names";
import type { Thought } from "../lib/types";

type Call = { method: string; path: string; body: unknown };
type Answer = (call: Call) => unknown;

const newDraft = "nowment:1:thought:new";
const saved: Thought = { id: 42, typeId: null, typeName: "Uncategorized", title: null, content: "Basil needs water", createdAt: "2026-12-24T01:00:00.000Z", updatedAt: "2026-12-24T01:00:00.000Z" };

let root: Root;
let calls: Call[];
let visits: string[];
let account: () => Response;
const realFetch = globalThis.fetch;

beforeEach(() => {
  localStorage.clear();
  calls = [];
  visits = [];
  account = () => Response.json({ id: "1" });
  globalThis.fetch = (async (url) => {
    assert.equal(url, "/api/auth/me");
    return account();
  }) as typeof fetch;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(navigator, "clipboard");
});

async function openEditor(id: number | null, answer: Answer) {
  const api = async (path: string, init: RequestInit = {}) => {
    const call = { method: init.method ?? "GET", path, body: typeof init.body === "string" ? JSON.parse(init.body) : null };
    calls.push(call);
    return answer(call);
  };
  const router = { replace: (href: string) => { visits.push(href); }, push() {}, prefetch() {}, refresh() {}, back() {}, forward() {} } as unknown as AppRouterInstance;
  const shell = { userId: "1", api, setStatus() {}, today: "2026-12-24" } as unknown as NowmentContext;
  const page = createElement(ShellContext.Provider, { value: shell }, createElement(ThoughtEditorPage, { id }));
  await act(async () => root.render(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: `/thoughts/${id ?? "new"}` },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() }, page)))
  ));
}

const emptyJournal: Answer = ({ method, path }) => {
  if (method === "GET" && (path === "/api/thought-types" || path === "/api/thoughts")) return [];
  throw new Error(`Unexpected ${method} ${path}`);
};

function field(name: string): HTMLInputElement | HTMLTextAreaElement {
  const label = [...document.querySelectorAll("label")].find((item) => item.textContent === name);
  assert.ok(label, `a field named ${name}`);
  return document.getElementById(label.htmlFor) as HTMLInputElement | HTMLTextAreaElement;
}

async function type(name: string, text: string) {
  const input = field(name);
  assert.equal(input.disabled, false, `${name} can be typed in`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

function button(name: string) {
  return [...document.querySelectorAll("button")].find((item) => item.textContent === name);
}

async function press(name: string) {
  const target = button(name);
  assert.ok(target, `a button named ${name}`);
  await act(async () => target.click());
}

async function until(done: () => boolean, what: string) {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  }
}

test("after a new thought is created, the editor stays locked while it leaves, so no keystroke rewrites the new-thought draft", async () => {
  await openEditor(null, (call) => call.method === "POST" && call.path === "/api/thoughts" ? saved : emptyJournal(call));
  await type("Thought", "Basil needs water");
  assert.ok(localStorage.getItem(newDraft), "the draft is kept while the thought is unsaved");

  await until(() => visits.length > 0, "the editor leaves for the new thought");

  assert.deepEqual(visits, ["/thoughts/42"]);
  assert.deepEqual(calls.filter((call) => call.method !== "GET"), [{ method: "POST", path: "/api/thoughts", body: { typeId: null, title: null, content: "Basil needs water" } }]);
  for (const name of ["Title (optional)", "Thought", "Add a tag"]) assert.equal(field(name).disabled, true, `${name} is locked`);
  assert.deepEqual(Object.keys(localStorage).filter((key) => key.startsWith(newDraft)), []);
});

test("a corrupt thought draft can be discarded, which unlocks the editor", async () => {
  localStorage.setItem(newDraft, "{not a draft");
  await openEditor(null, emptyJournal);

  const notice = document.querySelector("[role=alert]");
  assert.match(notice?.textContent ?? "", /Your saved draft could not be read\./);
  assert.equal(notice?.querySelector("pre")?.textContent, "{not a draft");
  assert.equal(field("Thought").disabled, true, "the editor is locked while the draft is unreadable");
  assert.equal(localStorage.getItem(newDraft), "{not a draft", "the draft is kept until it is discarded");

  await press("Discard draft");

  assert.equal(document.querySelectorAll("[role=alert]").length, 0);
  assert.equal(localStorage.getItem(newDraft), null);
  assert.equal(field("Thought").disabled, false, "the editor is unlocked");
  assert.equal(field("Thought").value, "");
});

test("a thought that is not there shows the not-found leaf, and any other failure offers a retry", async () => {
  const failing = (status: number): Answer => (call) => {
    if (/^\/api\/thoughts\/\d+$/.test(call.path)) throw Object.assign(new Error("Request failed."), { status });
    return emptyJournal(call);
  };

  await openEditor(42, failing(404));
  assert.match(document.body.textContent ?? "", /Thought not found\./);
  assert.equal(document.querySelectorAll("textarea").length, 0);
  assert.ok(!button("Retry thought"));

  await openEditor(43, failing(500));
  assert.doesNotMatch(document.body.textContent ?? "", /Thought not found\./);
  assert.match(document.querySelector("[role=alert]")?.textContent ?? "", /Request failed\./);
  assert.ok(button("Retry thought"));
  assert.equal(field("Thought").disabled, true);
});

test("a late answer for a thought already left does not disturb the one now open", async () => {
  let fail: (reason: Error) => void = () => {};
  const late = new Promise((_, reject) => { fail = reject; });
  await openEditor(41, (call) => call.path === "/api/thoughts/41" ? late : emptyJournal(call));
  await openEditor(null, emptyJournal);
  await act(async () => fail(Object.assign(new Error("Request failed."), { status: 404 })));

  assert.doesNotMatch(document.body.textContent ?? "", /Thought not found\./);
  assert.equal(field("Thought").disabled, false);
});

const deletedElsewhere: Answer = (call) => {
  if (/^\/api\/thoughts\/\d+$/.test(call.path)) throw Object.assign(new Error("Request failed."), { status: 404 });
  return emptyJournal(call);
};

test("a thought deleted on another device still shows the unsent changes this device holds", async () => {
  const draft = JSON.stringify({ typeId: null, title: "Balcony", content: "Basil needs more water" });
  localStorage.setItem("nowment:1:thought:42", draft);
  await openEditor(42, deletedElsewhere);
  await until(() => /This thought no longer exists\./.test(document.body.textContent ?? ""), "the page says the thought is gone");

  assert.equal(document.querySelector("pre")?.textContent, "Balcony\n\nBasil needs more water");
  assert.equal(localStorage.getItem("nowment:1:thought:42"), draft, "the draft is kept");
});

const goneDraft = "nowment:1:thought:42";
const unsent = JSON.stringify({ typeId: 7, title: "Balcony", content: "Basil needs more water" });
const gardenType = { id: 7, name: "Garden", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
const pendingLinks = () => pendingDraftLinks(userDraftKeys(localStorage, "1"), "1", "2026-12-24");
const writes = () => calls.filter((call) => call.method !== "GET");

function holdUnsent(value = unsent) {
  localStorage.setItem(goneDraft, value);
  localStorage.setItem(`${goneDraft}:base`, saved.updatedAt);
}

test("the unsent changes to a deleted thought can be copied, and copying keeps them", async () => {
  holdUnsent();
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { copied.push(text); } }, configurable: true });
  await openEditor(42, deletedElsewhere);
  await press("Copy text");

  assert.deepEqual(copied, ["Balcony\n\nBasil needs more water"]);
  assert.match(document.querySelector("section [role=status]")?.textContent ?? "", /Copied\./);
  assert.equal(localStorage.getItem(goneDraft), unsent);

  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  await press("Copy text");
  assert.match(document.body.textContent ?? "", /Copy failed\. Select the text and copy it yourself\./);
});

test("discarding the unsent changes to a deleted thought removes them and their link", async () => {
  holdUnsent();
  assert.deepEqual(pendingLinks().map((link) => link.href), ["/thoughts/42"]);
  await openEditor(42, deletedElsewhere);
  assert.deepEqual(pendingLinks().map((link) => link.href), ["/thoughts/42"], "opening the thought discards nothing");
  await press("Discard draft");

  assert.deepEqual(pendingLinks(), []);
  assert.equal(localStorage.length, 0);
  assert.match(document.body.textContent ?? "", /Thought not found\./);
  assert.deepEqual(writes(), []);
  await until(() => document.activeElement?.id === "thought-leaf-title", "focus moves to the heading");
});

test("discarding shows, and keeps, text that another tab wrote meanwhile", async () => {
  holdUnsent();
  await openEditor(42, deletedElsewhere);
  const newer = JSON.stringify({ typeId: null, title: null, content: "Written in the other tab" });
  localStorage.setItem(goneDraft, newer);
  await press("Discard draft");

  assert.equal(localStorage.getItem(goneDraft), newer);
  assert.equal(document.querySelector("pre")?.textContent, "Written in the other tab");
});

test("the unsent changes to a deleted thought can be saved as a new thought, with their type while it exists", async () => {
  for (const [types, typeId] of [[[gardenType], 7], [[], null]] as const) {
    calls = [];
    visits = [];
    holdUnsent();
    await openEditor(42, (call) => {
      if (call.method === "POST" && call.path === "/api/thoughts") {
        assert.equal(localStorage.getItem(goneDraft), unsent, "the draft is kept until the save lands");
        return { ...saved, id: 77 };
      }
      return call.path === "/api/thought-types" ? types : deletedElsewhere(call);
    });
    await press("Save as new thought");
    await until(() => visits.length > 0, "the page leaves for the new thought");

    assert.deepEqual(writes(), [{ method: "POST", path: "/api/thoughts", body: { typeId, title: "Balcony", content: "Basil needs more water" } }]);
    assert.deepEqual(visits, ["/thoughts/77"]);
    assert.equal(localStorage.length, 0);
    await openEditor(null, emptyJournal);
  }
});

test("a failed save as a new thought keeps the text, says why, and can be tried again", async () => {
  holdUnsent();
  const answers: (() => unknown)[] = [
    () => { throw Object.assign(new Error("Nowment is full."), { status: 413, code: "storage_full" }); },
    () => { throw new Error("The answer was lost."); },
    () => ({ ...saved, id: 77 })
  ];
  await openEditor(42, (call) => call.method === "POST" ? answers.shift()!() : deletedElsewhere(call));

  account = () => Response.json({ id: "2" });
  await press("Save as new thought");
  await until(() => /Your account changed\. Reload to continue\./.test(document.body.textContent ?? ""), "the changed account is reported");
  assert.deepEqual(writes(), [], "nothing is sent for another account");

  account = () => Response.json({ id: "1" });
  for (const problem of [/Nowment is full\./, /It may already be saved as a new thought\./]) {
    await press("Save as new thought");
    await until(() => problem.test(document.body.textContent ?? ""), `the page says ${problem}`);
    assert.equal(localStorage.getItem(goneDraft), unsent);
    assert.deepEqual(visits, []);
  }

  await openEditor(null, emptyJournal);
  await openEditor(42, (call) => call.method === "POST" ? answers.shift()!() : deletedElsewhere(call));
  assert.match(document.body.textContent ?? "", /It may already be saved as a new thought\./, "a second visit still warns");

  await press("Save as new thought");
  await until(() => visits.length > 0, "the third save lands");
  assert.equal(writes().length, 3);
  assert.equal(localStorage.length, 0);
});

test("text already saved or discarded in another tab is not saved again, and can still be copied", async () => {
  holdUnsent();
  await openEditor(42, deletedElsewhere);
  localStorage.clear();
  await press("Save as new thought");
  await until(() => /This text was already saved or discarded/.test(document.body.textContent ?? ""), "the page says so");

  assert.deepEqual(writes(), []);
  assert.equal(document.querySelector("pre")?.textContent, "Balcony\n\nBasil needs more water");
  assert.ok(button("Copy text"));
});

test("while the save is on its way the buttons keep focus and do nothing more", async () => {
  holdUnsent();
  let land: (thought: Thought) => void = () => {};
  const sent = new Promise<Thought>((resolve) => { land = resolve; });
  await openEditor(42, (call) => call.method === "POST" ? sent : deletedElsewhere(call));
  button("Save as new thought")?.focus();
  await press("Save as new thought");
  await until(() => writes().length === 1, "the save is sent");
  await press("Save as new thought");
  await press("Discard draft");

  assert.equal(document.activeElement?.textContent, "Save as new thought");
  assert.equal(writes().length, 1);
  assert.equal(localStorage.getItem(goneDraft), unsent);
  await act(async () => land({ ...saved, id: 77 }));
  await until(() => visits.length > 0, "the page leaves for the new thought");
});

test("another account's answer does not call a thought deleted while this device holds changes to it", async () => {
  holdUnsent();
  account = () => Response.json({ id: "2" });
  await openEditor(42, deletedElsewhere);
  await until(() => /Your account changed\. Reload to continue\./.test(document.body.textContent ?? ""), "the changed account is reported");

  assert.doesNotMatch(document.body.textContent ?? "", /no longer exists/);
  assert.ok(!button("Discard draft"));
  assert.equal(localStorage.getItem(goneDraft), unsent);
});

test("a new thought that was already created from the unsent changes is not created twice", async () => {
  holdUnsent();
  localStorage.setItem(`${goneDraft}:created`, "77");
  await openEditor(42, (call) => call.method === "PUT" && call.path === "/api/thoughts/77" ? { ...saved, id: 77 } : deletedElsewhere(call));
  await press("Save as new thought");
  await until(() => visits.length > 0, "the page leaves for the thought already created");

  assert.deepEqual(writes().map((call) => `${call.method} ${call.path}`), ["PUT /api/thoughts/77"]);
  assert.deepEqual(visits, ["/thoughts/77"]);
});

test("unreadable or empty changes to a deleted thought can only be discarded or copied", async () => {
  holdUnsent("{not a draft");
  await openEditor(42, deletedElsewhere);
  assert.equal(document.querySelector("pre")?.textContent, "{not a draft");
  assert.ok(button("Copy text"));
  assert.ok(!button("Save as new thought"));
  await press("Discard draft");
  assert.equal(localStorage.length, 0);

  await openEditor(null, emptyJournal);
  holdUnsent(JSON.stringify({ typeId: null, title: null, content: "" }));
  await openEditor(42, deletedElsewhere);
  assert.equal(document.querySelectorAll("pre").length, 0);
  assert.ok(!button("Copy text") && !button("Save as new thought"));
  await press("Discard draft");
  assert.equal(localStorage.length, 0);
});

test("unsent changes stored under the old name are shown for a deleted thought too", async () => {
  const oldDraft = `${oldDraftPrefixes("1")[1]}42`;
  localStorage.setItem(oldDraft, unsent);
  localStorage.setItem(`${oldDraft}:base`, saved.updatedAt);
  runInThisContext(moveOldStorageScript);
  await openEditor(42, deletedElsewhere);

  assert.match(document.body.textContent ?? "", /This thought no longer exists\./);
  assert.equal(document.querySelector("pre")?.textContent, "Balcony\n\nBasil needs more water");
  await press("Discard draft");
  assert.equal(localStorage.length, 0);
});
