import assert from "node:assert/strict";
import { DEFAULT_THOUGHT_TYPES } from "../lib/journal-keys";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createDeleteQueue, createThoughtSave, flushOnLeave, forgetThoughtCreate, isThoughtId, parseThoughtDraft, typeChipClass } from "../lib/thoughts";
import { createThoughtFilterNavigation } from "../features/thoughts/thought-list-page";
import { addTagToLine, countLine, createdLabel, dayHeading, dropTag, endLine, filterCounts, groupByDay, joinCapture, joinTagLine, newestTypeId, rowText, savedAtLabel, splitCapture, splitTagLine, starters, thoughtsHref, upsertThought } from "../features/thoughts/thought-view";
import { ThoughtMissing } from "../features/thoughts/thought-missing";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Thought } from "../lib/types";

test("search blur to the unchanged type selector applies the edited query once", () => {
  const visited: string[] = [];
  const queued: { run?: () => void } = {};
  const filters = createThoughtFilterNavigation(
    (query, typeId) => visited.push(`${query}|${typeId}`),
    (callback) => { queued.run = callback; return 1; },
    () => { queued.run = undefined; }
  );
  filters.blurSearch("new words", "7", "old words");
  assert.deepEqual(visited, []);
  queued.run?.();
  assert.deepEqual(visited, ["new words|7"]);

  filters.blurSearch("next words", "7", "new words");
  filters.apply("next words", "8");
  queued.run?.();
  assert.deepEqual(visited, ["new words|7", "next words|8"]);
});

test("New thought activation cancels a search blur before list navigation", () => {
  const visited: string[] = [];
  const queued: { run?: () => void } = {};
  const filters = createThoughtFilterNavigation(
    (query, typeId) => visited.push(`${query}|${typeId}`),
    (callback) => { queued.run = callback; return 1; },
    () => { queued.run = undefined; }
  );
  filters.blurSearch("edited", "7", "old");
  filters.activateLink();
  queued.run?.();
  assert.deepEqual(visited, []);

  filters.prepareLink();
  filters.blurSearch("edited", "7", "old");
  queued.run?.();
  assert.deepEqual(visited, []);
  filters.activateLink();
});

test("new thoughts create once then update the returned ID, and only the create reports created", async () => {
  const calls: string[] = [];
  const save = createThoughtSave(async (path) => {
    calls.push(path);
    return { id: 17, updatedAt: `saved ${calls.length}` };
  }, null);
  const first = await save(JSON.stringify({ typeId: null, title: null, content: "First" }));
  const second = await save(JSON.stringify({ typeId: null, title: "Named", content: "Second" }));
  assert.deepEqual(calls, ["/api/thoughts", "/api/thoughts/17"]);
  assert.deepEqual([first, second], [{ thought: { id: 17, updatedAt: "saved 1" }, created: true }, { thought: { id: 17, updatedAt: "saved 2" }, created: false }]);
});

test("an existing thought's saves never report created", async () => {
  const save = createThoughtSave(async (path, init) => ({ id: 5, path, method: init.method }), 5);
  assert.deepEqual(await save(JSON.stringify({ typeId: null, title: null, content: "Edit" })), { thought: { id: 5, path: "/api/thoughts/5", method: "PUT" }, created: false });
});

function mapStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
}

const draftKey = "daybook:7:thought:new";
const createdKey = `${draftKey}:created`;
const draftValue = '{"typeId":null,"title":null,"content":"First"}';

test("revisiting a new draft after its POST completes updates the created thought", async () => {
  const calls: string[] = [];
  const storage = mapStorage();
  const request = async (path: string) => { calls.push(path); return { id: 21 }; };
  const first = createThoughtSave(request, null, "daybook:one:thought:new", storage);
  const revisit = createThoughtSave(request, null, "daybook:one:thought:new", storage);
  await first('{"typeId":null,"title":null,"content":"First"}');
  await revisit('{"typeId":null,"title":null,"content":"Second"}');
  assert.deepEqual(calls, ["/api/thoughts", "/api/thoughts/21"]);
});

test("AC-15: an offline new thought rejects with a TypeError before any POST", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  });
  const storage = mapStorage();
  let requests = 0;
  const save = createThoughtSave(async () => { requests++; return { id: 17 }; }, null, draftKey, storage);
  await assert.rejects(save(draftValue), TypeError);
  assert.equal(requests, 0);
  assert.equal(storage.map.has(createdKey), false);
});

test("AC-16: a sent POST that fails is never auto-retryable", async () => {
  for (const failure of [new TypeError("fetch failed"), Object.assign(new Error("x"), { status: 503 })]) {
    const storage = mapStorage();
    const save = createThoughtSave(async () => { throw failure; }, null, draftKey, storage);
    await assert.rejects(save(draftValue), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error instanceof TypeError, false);
      assert.equal(error.message, "Save failed.");
      assert.equal((error as { status?: number }).status, undefined);
      return true;
    });
    assert.equal(storage.map.get(createdKey), "sending");
  }

  const rejected = mapStorage();
  const save400 = createThoughtSave(async () => { throw Object.assign(new Error("x"), { status: 400 }); }, null, draftKey, rejected);
  await assert.rejects(save400(draftValue), (error: unknown) => {
    assert.equal((error as Error).message, "x");
    assert.equal((error as { status?: number }).status, 400);
    return true;
  });
  assert.equal(rejected.map.has(createdKey), false);

  const put = createThoughtSave(async () => { throw new TypeError("fetch failed"); }, 5, draftKey, mapStorage());
  await assert.rejects(put(draftValue), TypeError);
});

test("AC-17 a 426 POST rethrows client_outdated", async () => {
  const storage = mapStorage();
  const save = createThoughtSave(async () => { throw Object.assign(new Error("Reload"), { status: 426, code: "client_outdated" }); }, null, draftKey, storage);
  await assert.rejects(save(draftValue), (error: unknown) => (error as { code?: string }).code === "client_outdated");
  assert.equal(storage.map.has(createdKey), false);
});

test("AC-39 a busy 503 POST is retryable", async () => {
  const storage = mapStorage();
  const busy = Object.assign(new Error("Nowment is busy. Try again in a moment."), { status: 503, code: "busy" });
  const save = createThoughtSave(async () => { throw busy; }, null, draftKey, storage);
  await assert.rejects(save(draftValue), (error: unknown) => {
    assert.equal(error, busy);
    assert.equal((error as { status?: number }).status, 503);
    assert.equal((error as { code?: string }).code, "busy");
    return true;
  });
  assert.equal(storage.map.has(createdKey), false);
});

test("an uncertain POST marker blocks any further POST until the marker is cleared", async () => {
  const storage = mapStorage();
  storage.setItem(createdKey, "sending");
  let posts = 0;
  const save = createThoughtSave(async () => { posts++; return { id: 9 }; }, null, draftKey, storage);
  await assert.rejects(save(draftValue), /Save failed/);
  assert.equal(posts, 0);
  storage.removeItem(createdKey);
  await save(draftValue);
  assert.equal(posts, 1);
});

test("AC-29: a persisted created id turns the next save into a PUT, reported as created on its first success", async () => {
  const storage = mapStorage();
  storage.setItem(createdKey, "42");
  const calls: string[] = [];
  let failNext = true;
  const save = createThoughtSave(async (path, init) => {
    calls.push(`${init.method} ${path}`);
    if (failNext) { failNext = false; throw new TypeError("fetch failed"); }
    return { id: 42 };
  }, null, draftKey, storage);
  await assert.rejects(save(draftValue), TypeError);
  assert.deepEqual(await save(draftValue), { thought: { id: 42 }, created: true });
  assert.deepEqual(await save(draftValue), { thought: { id: 42 }, created: false });
  assert.deepEqual(calls, ["PUT /api/thoughts/42", "PUT /api/thoughts/42", "PUT /api/thoughts/42"]);

  const fresh = mapStorage();
  await createThoughtSave(async () => ({ id: 17 }), null, draftKey, fresh)(draftValue);
  assert.equal(fresh.map.get(createdKey), "17");
  forgetThoughtCreate(draftKey, fresh);
  assert.equal(fresh.map.has(createdKey), false);
});

test("malformed draft JSON is rejected before a request", async () => {
  let requests = 0;
  const save = createThoughtSave(async () => { requests++; return { id: 17 }; }, null);
  await assert.rejects(save("{broken"), /Invalid thought draft/);
  assert.throws(() => parseThoughtDraft("{broken"), /Invalid thought draft/);
  assert.equal(requests, 0);
});

test("thought routes and created IDs require positive decimal safe integers", async () => {
  for (const value of ["1", "17", "9007199254740991"]) assert.equal(isThoughtId(value), true);
  for (const value of ["0", "-1", "+1", "01", "1.0", "1e2", "abc", "9007199254740992"]) assert.equal(isThoughtId(value), false);
  const save = createThoughtSave(async () => ({ id: 0 }), null);
  await assert.rejects(save('{"typeId":null,"title":null,"content":"First"}'), /Invalid thought ID/);
});

test("type chip colours cycle through three colours by type order, then fall back to muted", () => {
  const types = [{ id: 10 }, { id: 11 }, { id: 12 }, { id: 13 }, { id: 14 }];
  assert.deepEqual([10, 11, 12, 13, 14].map((id) => typeChipClass(types, id)), ["chip-0", "chip-1", "chip-2", "", "chip-0"]);
  assert.equal(typeChipClass(types, null), "");
  assert.equal(typeChipClass(types, 99), "");
});

const editorSource = () => readFileSync(new URL("../features/thoughts/thought-editor-page.tsx", import.meta.url), "utf8");

test("after a new thought is created, the editor locks until it leaves, so no keystroke rewrites the new-thought draft", () => {
  const source = editorSource();
  assert.match(source, /createdId\.current = null;\s+setLeaving\(true\);\s+forgetThoughtCreate\(draftKey\);\s+router\.replace\(/);
  assert.match(source, /const ready = [^;]*&& !leaving;/);
});

test("a corrupt thought draft can be discarded, which unlocks the editor", () => {
  const source = editorSource();
  const notice = source.slice(source.indexOf("Your saved draft could not be read."));
  assert.match(notice, /<button type="button" onClick=\{discardCorruptDraft\}>Discard draft<\/button>/);
  const discard = source.slice(source.indexOf("const discardCorruptDraft"), source.indexOf("const discardCorruptDraft") + 300);
  assert.match(discard, /removeDraft\(localStorage, draftKey\)/);
  assert.match(discard, /setCorruptDraft\(null\)/);
});

const thought = (id: number, fields: Partial<Thought> = {}): Thought => ({
  id, typeId: null, typeName: "Uncategorized", title: null, content: "", createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", ...fields
});

test("quick capture: the first line becomes the title and the rest the body", () => {
  assert.deepEqual(splitCapture("  Weekend project\nBuild a shelf\n\nAsk Mei  "), { title: "Weekend project", content: "Build a shelf\n\nAsk Mei" });
  assert.deepEqual(splitCapture("One line"), { title: "One line", content: "" });
  const long = "x".repeat(201);
  assert.deepEqual(splitCapture(`${long}\nmore`), { title: null, content: `${long}\nmore` });
  assert.equal(joinCapture({ title: "Weekend project", content: "Build a shelf" }), "Weekend project\nBuild a shelf");
  assert.equal(joinCapture({ title: null, content: "Only body" }), "Only body");
});

test("filter links keep q, typeId and tag on the current path", () => {
  assert.equal(thoughtsHref("/thoughts", { q: "", typeId: "", tag: "" }), "/thoughts");
  assert.equal(thoughtsHref("/thoughts/4", { q: "oak shelf", typeId: "2", tag: "home" }), "/thoughts/4?q=oak+shelf&typeId=2&tag=home");
});

test("trailing tag-only lines become chips and join back without loss", () => {
  assert.deepEqual(splitTagLine("Build a shelf\n\n#home #diy\n"), { body: "Build a shelf", tagLine: "#home #diy" });
  assert.deepEqual(splitTagLine("Plan the sprint #work"), { body: "Plan the sprint #work", tagLine: "" });
  assert.deepEqual(splitTagLine("#home"), { body: "", tagLine: "#home" });
  assert.equal(joinTagLine("Build a shelf", "#home #diy"), "Build a shelf\n\n#home #diy");
  assert.equal(joinTagLine("Typing \n", ""), "Typing \n");
  assert.equal(joinTagLine("", "#home"), "#home");
  const content = "Build a shelf\n\n#home";
  const parts = splitTagLine(content);
  assert.equal(joinTagLine(parts.body, parts.tagLine), content);
});

test("tags are added once and removed from the tag line and the text", () => {
  assert.equal(addTagToLine("", "#home"), "#home");
  assert.equal(addTagToLine("#home", "diy"), "#home #diy");
  assert.equal(addTagToLine("#home", "Home"), "#home");
  assert.equal(addTagToLine("#home", "3d"), null);
  assert.equal(addTagToLine("#home", "two words"), null);
  assert.deepEqual(dropTag({ title: "#Home plans", body: "Fix the #home shelf, not #homework", tagLine: "#home #diy" }, "home"),
    { title: "Home plans", body: "Fix the home shelf, not #homework", tagLine: "#diy" });
});

test("days are headed Today, Yesterday, then one long format", () => {
  assert.equal(dayHeading("2026-12-02", "2026-12-02"), "Today");
  assert.equal(dayHeading("2026-12-01", "2026-12-02"), "Yesterday");
  assert.equal(dayHeading("2026-11-30", "2026-12-02"), "Monday 30 November");
  assert.equal(dayHeading("2025-11-30", "2026-12-02"), "Sunday 30 November 2025");
  assert.equal(dayHeading("2025-12-31", "2026-01-01"), "Yesterday");
  assert.equal(createdLabel(new Date(2026, 10, 30, 7, 5).toISOString(), "2026-12-02"), "Created Monday 30 November, 07:05");
  assert.equal(createdLabel(new Date(2025, 10, 30, 23, 59).toISOString(), "2026-12-02"), "Created Sunday 30 November 2025, 23:59");
  assert.equal(savedAtLabel(new Date(2026, 11, 2, 0, 5)), "Saved at 00:05");
  assert.match(createdLabel("2026-12-01T12:14:00.000Z", "2026-12-02"), /^Created (Monday|Tuesday|Wednesday) \d+ December, \d{2}:\d{2}$/);
});

test("rows group by their local day in list order", () => {
  const groups = groupByDay([thought(1, { updatedAt: "2026-12-02T12:00:00" }), thought(2, { updatedAt: "2026-12-02T08:00:00" }), thought(3, { updatedAt: "2026-11-30T12:00:00" })], "2026-12-02");
  assert.deepEqual(groups.map((group) => [group.heading, group.thoughts.map((item) => item.id)]), [["Today", [1, 2]], ["Monday 30 November", [3]]]);
});

test("one count line follows the active filter, and the list ends kindly", () => {
  const none = { q: "", typeId: "", tag: "" };
  assert.equal(countLine(5, none, undefined), "5 thoughts, newest first");
  assert.equal(countLine(1, { ...none, tag: "home" }, undefined), "1 thought tagged #home");
  assert.equal(countLine(3, { ...none, typeId: "2" }, { id: 2, name: "Idea" }), "3 thoughts in Idea");
  assert.equal(countLine(0, { ...none, q: "oak" }, undefined), "0 thoughts matching “oak”");
  assert.equal(endLine(5), "That is all 5 thoughts.");
  assert.equal(endLine(1), "That is the only thought.");
});

test("filter counts cover types and tags, busiest tag first", () => {
  const counts = filterCounts([thought(1, { typeId: 2, content: "#home #diy" }), thought(2, { typeId: 2, title: "#home" }), thought(3, { content: "plain" })]);
  assert.equal(counts.types.get(2), 2);
  assert.equal(counts.types.get(null), 1);
  assert.deepEqual(counts.tags, [{ tag: "home", count: 2 }, { tag: "diy", count: 1 }]);
});

test("the capture defaults to the type of the newest thought that still exists", () => {
  const types = [{ id: 1, name: "Gratitude" }, { id: 2, name: "Idea" }];
  assert.equal(newestTypeId([thought(1, { typeId: 1, createdAt: "2026-12-01T00:00:00Z" }), thought(2, { typeId: 2, createdAt: "2026-12-02T00:00:00Z" })], types), 2);
  assert.equal(newestTypeId([thought(1, { typeId: 9 })], types), null);
  assert.equal(newestTypeId([], types), null);
  assert.deepEqual(starters([...types, { id: 3, name: "Dream" }]).map((item) => item.name), ["Gratitude", "Idea"]);
});

test("the thought types a new account starts with each get a starter and their own colour", () => {
  const names = DEFAULT_THOUGHT_TYPES;
  assert.deepEqual(names, ["Gratitude", "Idea", "Question"]);
  const types = names.map((name, index) => ({ id: index + 1, name }));
  assert.deepEqual(starters(types).map((item) => item.name), names);
  assert.deepEqual(types.map((type) => typeChipClass(types, type.id)), ["chip-0", "chip-1", "chip-2"]);
});

test("a saved thought moves to the top of the list in place", () => {
  const list = [thought(1, { updatedAt: "2026-12-02T10:00:00Z" }), thought(2, { updatedAt: "2026-12-01T10:00:00Z" })];
  assert.deepEqual(upsertThought(list, thought(2, { updatedAt: "2026-12-03T10:00:00Z", title: "Renamed" })).map((item) => [item.id, item.title]), [[2, "Renamed"], [1, null]]);
});

const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

test("Delete waits for Undo before it sends, and a newer delete sends the older one", async () => {
  const timers = new Map<number, () => void>();
  let next = 0;
  const queue = createDeleteQueue((run) => { timers.set(++next, run); return next; }, (timer) => { timers.delete(timer); });
  const sent: number[] = [];
  const run = (id: number) => async () => { sent.push(id); };

  queue.schedule(4, run(4));
  assert.deepEqual(queue.snapshot(), { pending: 4, undoable: true, deleted: [] });
  assert.equal(queue.undo(), 4);
  assert.equal(timers.size, 0);
  assert.deepEqual(sent, []);
  assert.equal(queue.snapshot().pending, null);

  queue.schedule(5, run(5));
  queue.schedule(6, run(6));
  await settle();
  assert.deepEqual(sent, [5]);
  assert.deepEqual(queue.snapshot(), { pending: 6, undoable: true, deleted: [5] });

  [...timers.values()].at(-1)?.();
  assert.equal(queue.snapshot().undoable, false);
  assert.equal(queue.undo(), null);
  await settle();
  assert.deepEqual(queue.snapshot(), { pending: null, undoable: false, deleted: [5, 6] });
});

test("a failed delete brings the thought back", async () => {
  const timers: (() => void)[] = [];
  const queue = createDeleteQueue((run) => timers.push(run), () => {});
  queue.schedule(7, async () => { throw new Error("offline"); });
  timers[0]();
  await settle();
  assert.deepEqual(queue.snapshot(), { pending: null, undoable: false, deleted: [] });
});

test("a pending delete is sent at once, marked as leaving, when the page is left", async () => {
  const timers = new Map<number, () => void>();
  let next = 0;
  const queue = createDeleteQueue((run) => { timers.set(++next, run); return next; }, (timer) => { timers.delete(timer); });
  const sent: [number, boolean][] = [];
  await queue.flush();
  queue.schedule(8, async (leaving) => { sent.push([8, leaving]); });
  await queue.flush();
  assert.deepEqual(sent, [[8, true]]);
  assert.equal(timers.size, 0);
  assert.equal(queue.undo(), null);
  assert.deepEqual(queue.snapshot(), { pending: null, undoable: false, deleted: [8] });
  await queue.flush();
  assert.deepEqual(sent, [[8, true]]);

  queue.schedule(9, async (leaving) => { sent.push([9, leaving]); });
  [...timers.values()][0]();
  await settle();
  assert.deepEqual(sent, [[8, true], [9, false]]);
});

test("leaving the page flushes on pagehide and when the tab is hidden, and stops after cleanup", () => {
  const listen = () => {
    const handlers = new Map<string, () => void>();
    return { handlers, addEventListener: (type: string, handler: () => void) => { handlers.set(type, handler); }, removeEventListener: (type: string) => { handlers.delete(type); } };
  };
  const win = listen();
  const doc = { ...listen(), visibilityState: "visible" as DocumentVisibilityState };
  let flushed = 0;
  const stop = flushOnLeave(win as unknown as Window, doc as unknown as Document, () => { flushed++; });
  doc.handlers.get("visibilitychange")?.();
  assert.equal(flushed, 0);
  doc.visibilityState = "hidden";
  doc.handlers.get("visibilitychange")?.();
  win.handlers.get("pagehide")?.();
  assert.equal(flushed, 2);
  stop();
  assert.equal(win.handlers.size + doc.handlers.size, 0);
});

test("thought deletion still sends on leave or sign-out and removes the thought's drafts", () => {
  const editor = readFileSync(new URL("../features/thoughts/thought-editor-page.tsx", import.meta.url), "utf8");
  const run = editor.slice(editor.indexOf("const deleteThought"));
  assert.match(run, /if \(leaving\) forgetDraft\(\);/);
  assert.match(run, /api<null>\(`\/api\/thoughts\/\$\{thoughtId\}`, \{ method: "DELETE", keepalive: true \}\);\s*forgetDraft\(\);/);
  assert.match(run, /const forgetDraft = \(\) => \{ try \{ removeDraft\(localStorage, key\); \} catch \{\} \};/);
  const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /useEffect\(\(\) => flushOnLeave\(window, document, thoughtDeletes\.flush\), \[\]\);/);
  assert.match(shell, /const signOutNow = useCallback\(async \(\) => \{\s*await thoughtDeletes\.flush\(\);\s*await signOutDevice\(/);
});

const listSource = () => readFileSync(new URL("../features/thoughts/thought-list-page.tsx", import.meta.url), "utf8");
const captureSource = () => readFileSync(new URL("../features/thoughts/quick-capture.tsx", import.meta.url), "utf8");

test("quick capture saves through createThoughtSave on the new-thought draft key, Enter saves and Shift+Enter adds a line", () => {
  const source = captureSource();
  assert.match(source, /const draftKey = `daybook:\$\{userId\}:thought:new`;/);
  assert.match(source, /createThoughtSave\(\(path, init\) => api<Thought>\(path, init\), null, draftKey\);/);
  assert.match(source, /event\.key === "Enter" && !event\.shiftKey && !event\.nativeEvent\.isComposing/);
  assert.match(source, /aria-keyshortcuts="N"/);
  assert.match(source, /placeholder="Jot a thought…"/);
});

test("the list keeps the search label and the one Filters button", () => {
  const source = listSource();
  assert.match(source, /placeholder="Search titles, text and tags"/);
  assert.match(source, /<ThoughtFilterMenu /);
  assert.match(source, /<ThoughtTypesDialog /);
});

test("a row's title and preview leave out the trailing tags its chips already show", () => {
  assert.equal(rowText("Evening pottery (Tue), Writing workshop (Sat). #decisions", ["decisions"]), "Evening pottery (Tue), Writing workshop (Sat).");
  assert.equal(rowText("Ask Sam about the trail map for Saturday #walks", ["walks"]), "Ask Sam about the trail map for Saturday");
  assert.equal(rowText("Quiet morning\n\n#Mornings #light #extra", ["mornings", "light"]), "Quiet morning #extra");
  assert.equal(rowText("A #walk in the rain", ["walk"]), "A #walk in the rain");
  assert.equal(rowText("No tags here.", []), "No tags here.");
  assert.equal(rowText("#gifts", ["gifts"]), "");
  assert.equal(rowText("Ends with a hash #", ["x"]), "Ends with a hash #");
});

test("rowText reads a long unbroken run in linear time", () => {
  const run = "x".repeat(200_000);
  const started = performance.now();
  assert.equal(rowText(`${run} after #walks`, ["walks"]), `${run} after`);
  assert.equal(rowText(`Title ${run} tail`, []), `Title ${run} tail`);
  assert.ok(performance.now() - started < 1000, `took ${Math.round(performance.now() - started)} ms`);
});

test("the thought list rows use rowText for the title and preview", () => {
  const list = readFileSync(new URL("../features/thoughts/thought-list-page.tsx", import.meta.url), "utf8");
  assert.match(list, /const shownTags = tags\.slice\(0, 2\);/);
  assert.match(list, /rowText\(thoughtLabel\(thought\), shownTags\) \|\| thoughtLabel\(thought\)/);
  assert.match(list, /const preview = thought\.title \? rowText\(thought\.content, shownTags\) : "";/);
  assert.match(list, /\{preview && <span className=\{styles\.rowPreview\}>\{markdownToPlain\(preview\)\}<\/span>\}/);
});

test("a thought that is not there shows a not-found leaf with a way back, not an empty editor", () => {
  const html = renderToStaticMarkup(createElement(ThoughtMissing, { filters: { q: "basil", typeId: "", tag: "" } }));
  assert.match(html, /<section class="leaf [^"]*" aria-labelledby="thought-leaf-title"><h2 id="thought-leaf-title"[^>]*>Thought not found\.<\/h2>/);
  assert.ok(html.includes("It may have been deleted, or the link is not quite right."));
  assert.match(html, /<a class="button-link primary" href="\/thoughts\?q=basil">Back to thoughts<\/a>/);
  assert.match(html, /<a class="button-link secondary" href="\/thoughts\/new">New thought<\/a>/);
  assert.ok(!html.includes("Retry") && !html.includes("<textarea") && !html.includes(`id="thought-title"`));
  const source = editorSource();
  assert.match(source, /if \(!controller\.signal\.aborted && cause\.name !== "AbortError"\) \{\s*if \(id !== null && \(cause as Error & \{ status\?: number \}\)\.status === 404\) setMissing\(true\);\s*else setError/);
  assert.match(source, /if \(missing\) return <ThoughtMissing filters=\{filters\} \/>;/);
});

test("the thoughts list is a flat panel and the quick capture is its own perforated leaf", () => {
  const list = readFileSync(new URL("../features/thoughts/thought-list-page.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../features/thoughts/thought-list.module.css", import.meta.url), "utf8");
  assert.match(list, /const capture = !editor;/);
  assert.match(list, /\{captureLeaf && <div className=\{`leaf leaf-perforated \$\{styles\.captureLeaf\}`\}>\{captureLeaf\}<\/div>\}/);
  assert.match(list, /<div className=\{`panel \$\{styles\.listPane\}`\}>/);
  assert.ok(list.indexOf("styles.captureLeaf") < list.indexOf("styles.listPane"), "the capture comes first, so phones show it above the list");
  assert.match(list, /selectedId !== null && <Link className="secondary button-link" href=\{thoughtsHref\("\/thoughts\/new", filters\)\}/);
  assert.match(css, /grid-template-areas: "list main";/);
  assert.match(css, /div\.captureLeaf \{\s*grid-area: main;/);
  assert.match(css, /@media \(max-width: 1023px\) \{\s*\.panes \{\s*grid-template-columns: minmax\(0, 1fr\);\s*grid-template-areas: none;/);
});

test("the thought editor folds its type, created date, formatting help, place and media into small menus", () => {
  const editor = readFileSync(new URL("../features/thoughts/thought-editor-page.tsx", import.meta.url), "utf8");
  const place = readFileSync(new URL("../components/place-control.tsx", import.meta.url), "utf8");
  const media = readFileSync(new URL("../components/media-strip.tsx", import.meta.url), "utf8");
  const popover = readFileSync(new URL("../components/use-popover.ts", import.meta.url), "utf8");
  assert.match(editor, /className=\{`leaf leaf-perforated \$\{styles\.leaf\}`\}/);
  assert.match(editor, /aria-controls="thought-type-menu"/);
  assert.match(editor, /\{ id: null, name: "No type" \}/);
  assert.match(editor, /aria-controls="thought-more"[^>]*>\{dots\}More<\/button>/);
  assert.match(editor, /placeholder="Write more here \(optional\)"/);
  assert.match(editor, /<div id="thought-more"[^>]*>\s*\{createdAt && <p className=\{styles\.menuNote\}>\{createdLabel\(createdAt, today\)\}<\/p>\}/);
  assert.ok(!editor.includes("styles.created"), "the created date lives in More");
  assert.match(editor, /<PlaceControl [^>]*compact \/>/);
  assert.match(editor, /<MediaStrip [^>]*compact \/>/);
  assert.match(place, /className=\{compact \? "visually-hidden" : styles\.heading\}>Place</);
  for (const label of ["Open in OpenStreetMap", "Change place", "Remove place"]) assert.ok(place.includes(`className="pop-menu-item"`) && place.includes(label), label);
  assert.match(media, /className=\{compact \? "visually-hidden" : styles\.heading\}>Photos and audio</);
  for (const label of [">Add photo<", ">Record audio<", ">Add audio file<", "Stop recording"]) assert.ok(media.includes(label), label);
  assert.match(popover, /if \(event\.key !== "Escape"\) return;\s*event\.preventDefault\(\);\s*setOpen\(false\);\s*button\.current\?\.focus\(\);/);
});
