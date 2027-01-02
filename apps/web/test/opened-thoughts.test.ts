import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThoughtEditorPage } from "../features/thoughts/thought-editor-page";
import { ThoughtListPage, ThoughtsScreen } from "../features/thoughts/thought-list-page";
import { createOpenedThoughts, forgetOpenedThoughts, openedThoughts } from "../features/thoughts/opened-thoughts";
import type { ApiClient } from "../lib/api";
import type { Thought, ThoughtType } from "../lib/types";
import { button, renderPage } from "./page";

const minute = (value: number) => new Date(Date.UTC(2026, 11, 30, 0, value)).toISOString();

function server(count: number, { stamps = true } = {}) {
  const thoughts = new Map<number, Thought>();
  const types: ThoughtType[] = [{ id: 7, name: "Idea" }, { id: 8, name: "Work" }];
  const requests: string[] = [];
  let writes = 0;
  const put = (id: number, change: Partial<Thought> = {}) => {
    writes++;
    const old = thoughts.get(id);
    thoughts.set(id, { id, typeId: null, typeName: "Uncategorized", title: `Title ${id}`, content: `Text ${id}`, createdAt: minute(id), updatedAt: minute(id), ...old, ...change, ...(stamps ? { stamp: `s${writes}` } : {}) });
    return answer(id);
  };
  const answer = (id: number) => { const thought = thoughts.get(id)!; return { ...thought, typeName: types.find((type) => type.id === thought.typeId)?.name ?? "Uncategorized" }; };
  for (let id = 1; id <= count; id++) put(id);
  const state = { thoughts, types, requests, put, offline: false, cut: false, hold: null as Promise<void> | null };
  const api = (async (path: string, init?: RequestInit) => {
    requests.push(path);
    const listed = [...thoughts.keys()].map(answer).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id);
    const marks = Object.fromEntries([...thoughts.values()].map((thought) => [thought.id, thought.stamp]));
    const one = thoughts.has(Number(path.split("/").pop())) ? answer(Number(path.split("/").pop())) : null;
    if (state.hold) await state.hold;
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (state.offline) throw new TypeError("Failed to fetch");
    if (path === "/api/thought-types") return types.map((type) => ({ ...type }));
    if (path === "/api/thoughts") return listed;
    if (path === "/api/thoughts/stamps" && stamps) return state.cut ? {} : { stamps: marks };
    if (one) return one;
    throw Object.assign(new Error("Not found"), { status: 404 });
  }) as ApiClient;
  return Object.assign(state, { api });
}

const signal = () => new AbortController().signal;
const ids = (opened: ReturnType<typeof createOpenedThoughts>) => opened.snapshot().thoughts?.map((thought) => thought.id) ?? null;
const since = (requests: string[]) => requests.splice(0).filter((path) => path !== "/api/thought-types");

test("a second visit asks only for the stamps and keeps the same thoughts", async () => {
  const remote = server(50);
  const opened = createOpenedThoughts(remote.api);
  await opened.refresh(signal());
  assert.deepEqual(since(remote.requests), ["/api/thoughts"]);
  const first = opened.snapshot().thoughts!;
  await opened.refresh(signal());
  assert.deepEqual(since(remote.requests), ["/api/thoughts/stamps"]);
  assert.ok(opened.snapshot().thoughts!.every((thought, index) => thought === first[index]));
});

test("edits, new thoughts, places and deletes from another device arrive one by one", async () => {
  const remote = server(50);
  const opened = createOpenedThoughts(remote.api);
  await opened.refresh(signal());
  since(remote.requests);
  remote.put(3, { title: "Edited elsewhere", updatedAt: minute(90) });
  remote.put(51, { updatedAt: minute(80) });
  remote.put(9, { place: { label: "Synthetic harbour" } as Thought["place"] });
  remote.thoughts.delete(50);
  await opened.refresh(signal());
  assert.deepEqual(since(remote.requests).sort(), ["/api/thoughts/3", "/api/thoughts/51", "/api/thoughts/9", "/api/thoughts/stamps"]);
  assert.deepEqual(ids(opened)!.slice(0, 3), [3, 51, 49]);
  assert.equal(ids(opened)!.length, 50);
  assert.equal(opened.snapshot().thoughts![0].title, "Edited elsewhere");
  assert.equal(opened.snapshot().thoughts!.find((thought) => thought.id === 9)?.place?.label, "Synthetic harbour");
});

test("a thought saved here needs no download, and a save during a refresh is not lost to its answer", async () => {
  const remote = server(50);
  const opened = createOpenedThoughts(remote.api);
  await opened.refresh(signal());
  opened.saved(remote.put(5, { title: "Saved here", updatedAt: minute(100) }));
  since(remote.requests);
  await opened.refresh(signal());
  assert.deepEqual(since(remote.requests), ["/api/thoughts/stamps"]);

  let answer = () => {};
  remote.hold = new Promise((resolve) => { answer = resolve; });
  remote.put(6, { title: "Edited elsewhere", updatedAt: minute(101) });
  const refreshing = opened.refresh(signal());
  opened.saved(remote.put(5, { title: "Saved again", updatedAt: minute(102) }));
  opened.saved(remote.put(60, { title: "Captured", updatedAt: minute(103) }));
  answer();
  await refreshing;
  assert.deepEqual(opened.snapshot().thoughts!.slice(0, 3).map((thought) => thought.title), ["Captured", "Saved again", "Edited elsewhere"]);
});

test("a thought captured while the first list is still loading stays in it", async () => {
  const remote = server(3);
  let answer = () => {};
  remote.hold = new Promise((resolve) => { answer = resolve; });
  const opened = createOpenedThoughts(remote.api);
  const refreshing = opened.refresh(signal());
  opened.saved(remote.put(4, { updatedAt: minute(200) }));
  answer();
  await refreshing;
  assert.deepEqual(ids(opened), [4, 3, 2, 1]);
});

test("a renamed or deleted type changes its thoughts without a download", async () => {
  const remote = server(4);
  remote.put(2, { typeId: 7 });
  const opened = createOpenedThoughts(remote.api);
  await opened.refresh(signal());
  since(remote.requests);
  const second = () => opened.snapshot().thoughts!.find((thought) => thought.id === 2)!;
  assert.equal(second().typeName, "Idea");
  opened.setTypes((types) => types.map((type) => type.id === 7 ? { ...type, name: "Plan" } : type));
  assert.equal(second().typeName, "Plan");
  remote.types.splice(0, 1);
  remote.thoughts.set(2, { ...remote.thoughts.get(2)!, typeId: null });
  await opened.refresh(signal());
  assert.deepEqual([second().typeId, second().typeName], [null, "Uncategorized"]);
  assert.deepEqual(since(remote.requests), ["/api/thoughts/stamps"]);
});

test("many changes, and a server without stamps, download the whole list once", async () => {
  const remote = server(50);
  const opened = createOpenedThoughts(remote.api);
  await opened.refresh(signal());
  since(remote.requests);
  for (let id = 1; id <= 30; id++) remote.put(id, { title: "Changed" });
  await opened.refresh(signal());
  assert.deepEqual(since(remote.requests), ["/api/thoughts/stamps", "/api/thoughts"]);
  assert.equal(opened.snapshot().thoughts!.filter((thought) => thought.title === "Changed").length, 30);

  const old = server(5, { stamps: false });
  const before = createOpenedThoughts(old.api);
  await before.refresh(signal());
  old.thoughts.delete(5);
  old.put(4, { title: "Changed" });
  since(old.requests);
  await before.refresh(signal());
  assert.deepEqual(since(old.requests), ["/api/thoughts/stamps", "/api/thoughts"]);
  assert.deepEqual(before.snapshot().thoughts!.map((thought) => thought.title), ["Changed", "Title 3", "Title 2", "Title 1"]);
});

test("after a restore on another device the old thoughts give way to loading, not to a partial list", async () => {
  const remote = server(5);
  const opened = createOpenedThoughts(remote.api);
  await opened.refresh(signal());
  remote.thoughts.clear();
  for (let id = 101; id <= 103; id++) remote.put(id);
  const seen: (number[] | null)[] = [];
  opened.subscribe(() => seen.push(ids(opened)));
  await opened.refresh(signal());
  assert.deepEqual(seen, [null, [103, 102, 101]]);
});

test("a failed, cut short or aborted refresh leaves the held thoughts as they were", async () => {
  const remote = server(5);
  const opened = createOpenedThoughts(remote.api);
  await opened.refresh(signal());
  const held = opened.snapshot();
  remote.put(2, { title: "Changed" });
  remote.offline = true;
  await assert.rejects(opened.refresh(signal()), /Failed to fetch/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(opened.refresh(controller.signal), { name: "AbortError" });
  assert.equal(opened.snapshot(), held);
  remote.offline = false;
  remote.cut = true;
  await assert.rejects(opened.refresh(signal()), /Unable to load thoughts/);
  assert.equal(opened.snapshot(), held);
  remote.cut = false;
  await opened.refresh(signal());
  assert.equal(opened.snapshot().thoughts!.find((thought) => thought.id === 2)?.title, "Changed");
});

let root: Root;
beforeEach(() => { localStorage.clear(); root = createRoot(document.body.appendChild(document.createElement("div"))); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

const list = (api: ApiClient) => renderPage(root, createElement(ThoughtListPage), { path: "/thoughts", today: "2026-12-31", api });
const open = (api: ApiClient) => renderPage(root, createElement(ThoughtsScreen, { key: "editor", selectedId: 2, editor: () => createElement("p") }), { path: "/thoughts/2", today: "2026-12-31", api });
const rows = () => [...document.querySelectorAll("a[data-thought-row]")].map((row) => row.getAttribute("href"));

test("the list is there at once on the next Thoughts page, and a lost connection says so above it", async () => {
  const remote = server(3);
  await list(remote.api);
  assert.deepEqual(rows(), ["/thoughts/3", "/thoughts/2", "/thoughts/1"]);
  let answer = () => {};
  remote.hold = new Promise((resolve) => { answer = resolve; });
  await open(remote.api);
  assert.equal(rows().length, 3);
  assert.equal(document.querySelector("[role=status]"), null);
  remote.offline = true;
  await act(async () => answer());
  assert.match(document.querySelector("[role=alert]")!.textContent!, /Failed to fetch/);
  assert.equal(rows().length, 3);
  remote.offline = false;
  remote.put(4);
  await act(async () => button("Retry thoughts")!.click());
  assert.equal(document.querySelector("[role=alert]"), null);
  assert.equal(rows().length, 4);
});

test("another account and a restored backup start from nothing", async () => {
  const remote = server(3);
  await list(remote.api);
  const other = server(1);
  other.hold = new Promise(() => {});
  await list(other.api);
  assert.deepEqual(rows(), []);
  assert.match(document.body.textContent!, /Loading thoughts/);
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  forgetOpenedThoughts(remote.api);
  remote.hold = new Promise(() => {});
  await list(remote.api);
  assert.deepEqual(rows(), []);
});

test("the editor waits for the server's text and never shows the held copy", async () => {
  const remote = server(3);
  await openedThoughts(remote.api).refresh(signal());
  remote.put(2, { title: "Newer elsewhere", content: "Newer text", updatedAt: minute(90) });
  let answer = () => {};
  remote.hold = new Promise((resolve) => { answer = resolve; });
  await renderPage(root, createElement(ThoughtEditorPage, { id: 2 }), { path: "/thoughts/2", today: "2026-12-31", api: remote.api });
  const title = () => document.querySelector<HTMLInputElement>("#thought-title")!;
  const text = () => document.querySelector<HTMLTextAreaElement>("#thought-content")!;
  assert.equal(rows().length, 3);
  assert.deepEqual([title().disabled, title().value, text().disabled, text().value], [true, "", true, ""]);
  await act(async () => answer());
  assert.deepEqual([title().disabled, title().value, text().disabled, text().value], [false, "Newer elsewhere", false, "Newer text"]);
});

test("an older answer that lands late is corrected by the next refresh", async () => {
  const remote = server(3);
  const opened = createOpenedThoughts(remote.api);
  await opened.refresh(signal());
  const late = remote.put(2, { title: "Saved here", updatedAt: minute(90) });
  remote.put(2, { title: "Edited elsewhere", updatedAt: minute(91) });
  await opened.refresh(signal());
  opened.saved(late);
  remote.thoughts.delete(1);
  opened.saved({ ...late, id: 1 });
  await opened.refresh(signal());
  assert.deepEqual(opened.snapshot().thoughts!.map((thought) => thought.title), ["Edited elsewhere", "Title 3"]);
});
