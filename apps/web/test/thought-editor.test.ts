import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ShellContext, type DaybookContext } from "../components/app-shell";
import { ThoughtEditorPage } from "../features/thoughts/thought-editor-page";
import type { Thought } from "../lib/types";

type Call = { method: string; path: string; body: unknown };
type Answer = (call: Call) => unknown;

const newDraft = "nowment:1:thought:new";
const saved: Thought = { id: 42, typeId: null, typeName: "Uncategorized", title: null, content: "Basil needs water", createdAt: "2026-12-24T01:00:00.000Z", updatedAt: "2026-12-24T01:00:00.000Z" };

let root: Root;
let calls: Call[];
let visits: string[];

beforeEach(() => {
  localStorage.clear();
  calls = [];
  visits = [];
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

async function openEditor(id: number | null, answer: Answer) {
  const api = async (path: string, init: RequestInit = {}) => {
    const call = { method: init.method ?? "GET", path, body: typeof init.body === "string" ? JSON.parse(init.body) : null };
    calls.push(call);
    return answer(call);
  };
  const router = { replace: (href: string) => { visits.push(href); }, push() {}, prefetch() {}, refresh() {}, back() {}, forward() {} } as unknown as AppRouterInstance;
  const shell = { userId: "1", api, setStatus() {}, today: "2026-12-24" } as unknown as DaybookContext;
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
