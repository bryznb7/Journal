import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThoughtListPage } from "../features/thoughts/thought-list-page";
import type { Thought } from "../lib/types";
import { button, field, renderPage, setText } from "./page";

let root: Root;
let kept: Thought[];
let pendingSaves: (() => void)[];

beforeEach(async () => {
  localStorage.clear();
  kept = [];
  pendingSaves = [];
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const api = async (path: string, init: RequestInit = {}) => {
    if (init.method === "POST" && path === "/api/thoughts") {
      const { title, content } = JSON.parse(String(init.body)) as Pick<Thought, "title" | "content">;
      const at = "2026-12-31T01:00:00.000Z";
      const thought: Thought = { id: kept.length + 1, typeId: null, typeName: "Uncategorized", title, content, createdAt: at, updatedAt: at };
      kept.push(thought);
      return new Promise((resolve) => pendingSaves.push(() => resolve(thought)));
    }
    if (path === "/api/thought-types") return [{ id: 7, name: "Idea" }];
    if (path === "/api/thoughts") return [...kept];
    throw new Error(`Unexpected ${init.method ?? "GET"} ${path}`);
  };
  await renderPage(root, createElement(ThoughtListPage), { path: "/thoughts", today: "2026-12-31", api });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

async function pressSave() {
  const save = button("Save");
  assert.ok(save, "a Save button");
  await act(async () => { save.focus(); save.click(); });
}

async function typeAtCursor(text: string) {
  const input = document.activeElement as HTMLInputElement | HTMLTextAreaElement;
  await setText(input, input.value + text);
}

async function pressEnter() {
  await act(async () => { document.activeElement?.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
}

async function finishSave() {
  const answer = pendingSaves.shift();
  assert.ok(answer, "a save is waiting for its answer");
  await act(async () => answer());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
}

async function capture(text: string) {
  await typeAtCursor(text);
  await pressEnter();
  await finishSave();
}

test("a save that finishes after the person moved to the search box leaves the cursor there", async () => {
  field("Your thought").focus();
  await capture("Basil needs water");
  await typeAtCursor("Mint needs shade");
  await pressSave();

  field("Search titles, text and tags").focus();
  await typeAtCursor("bas");
  await finishSave();
  await typeAtCursor("il");

  assert.equal(field("Search titles, text and tags").value, "basil");
  assert.equal(field("Your thought").value, "");
});

test("thoughts are kept one after another with Enter, without a click between them", async () => {
  field("Your thought").focus();
  await capture("Basil needs water");
  await capture("Mint needs shade");
  await capture("Sage needs sun");

  assert.deepEqual(kept.map((thought) => thought.title || thought.content), ["Basil needs water", "Mint needs shade", "Sage needs sun"]);
  assert.ok(document.activeElement === field("Your thought"), "the cursor is in the capture box");
});

test("saving with the Save button returns the cursor to the capture box", async () => {
  field("Your thought").focus();
  await capture("Basil needs water");
  await typeAtCursor("Mint needs shade");
  await pressSave();
  await finishSave();

  assert.ok(document.activeElement === field("Your thought"), "the cursor is in the capture box");
});

test("a type chip that had the cursor hands it to the capture box when the save clears the chips", async () => {
  field("Your thought").focus();
  await capture("Basil needs water");
  await typeAtCursor("Mint needs shade");
  await pressSave();
  const chip = button("Idea");
  assert.ok(chip, "a chip for the type Idea");
  chip.focus();
  await finishSave();

  assert.equal(button("Idea"), undefined);
  assert.ok(document.activeElement === field("Your thought"), "the cursor is in the capture box");
});
