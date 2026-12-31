import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ShellContext, type NowmentContext } from "../components/app-shell";
import { ThoughtListPage } from "../features/thoughts/thought-list-page";
import type { Thought } from "../lib/types";

let root: Root;
let kept: Thought[];
let answers: (() => void)[];

beforeEach(async () => {
  localStorage.clear();
  kept = [];
  answers = [];
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const api = async (path: string, init: RequestInit = {}) => {
    if (init.method === "POST" && path === "/api/thoughts") {
      const { title, content } = JSON.parse(String(init.body)) as Pick<Thought, "title" | "content">;
      const at = "2026-12-31T01:00:00.000Z";
      const thought: Thought = { id: kept.length + 1, typeId: null, typeName: "Uncategorized", title, content, createdAt: at, updatedAt: at };
      kept.push(thought);
      return new Promise((resolve) => answers.push(() => resolve(thought)));
    }
    if (path === "/api/thought-types") return [];
    if (path === "/api/thoughts") return [...kept];
    throw new Error(`Unexpected ${init.method ?? "GET"} ${path}`);
  };
  const router = { replace() {}, push() {}, prefetch() {}, refresh() {}, back() {}, forward() {} } as unknown as AppRouterInstance;
  const shell = { userId: "1", api, setStatus() {}, today: "2026-12-31" } as unknown as NowmentContext;
  await act(async () => root.render(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: "/thoughts" },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ShellContext.Provider, { value: shell }, createElement(ThoughtListPage)))))
  ));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

function field(name: string) {
  const label = [...document.querySelectorAll("label")].find((item) => item.textContent === name);
  assert.ok(label, `a field named ${name}`);
  return document.getElementById(label.htmlFor) as HTMLInputElement | HTMLTextAreaElement;
}

function saveButton() {
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent === "Save");
  assert.ok(button, "a Save button");
  return button;
}

async function typeAtCursor(text: string) {
  const input = document.activeElement as HTMLInputElement | HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, input.value + text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

async function pressEnter() {
  await act(async () => { document.activeElement?.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
}

async function finishSave() {
  const answer = answers.shift();
  assert.ok(answer, "a save is waiting for its answer");
  await act(async () => {
    answer();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

async function keep(text: string) {
  await typeAtCursor(text);
  await pressEnter();
  await finishSave();
}

test("a save that finishes after the person moved to the search box leaves the cursor there", async () => {
  field("Your thought").focus();
  await keep("Basil needs water");
  await typeAtCursor("Mint needs shade");
  await act(async () => { saveButton().focus(); saveButton().click(); });

  field("Search titles, text and tags").focus();
  await typeAtCursor("bas");
  await finishSave();
  await typeAtCursor("il");

  assert.equal(field("Search titles, text and tags").value, "basil");
  assert.equal(field("Your thought").value, "");
});

test("thoughts are kept one after another with Enter, without a click between them", async () => {
  field("Your thought").focus();
  await keep("Basil needs water");
  await keep("Mint needs shade");
  await keep("Sage needs sun");

  assert.deepEqual(kept.map((thought) => thought.title || thought.content), ["Basil needs water", "Mint needs shade", "Sage needs sun"]);
  assert.ok(document.activeElement === field("Your thought"), "the cursor is in the capture box");
});

test("saving with the Save button returns the cursor to the capture box", async () => {
  field("Your thought").focus();
  await keep("Basil needs water");
  await typeAtCursor("Mint needs shade");
  await act(async () => { saveButton().focus(); saveButton().click(); });
  await finishSave();

  assert.ok(document.activeElement === field("Your thought"), "the cursor is in the capture box");
});
