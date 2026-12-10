import assert from "node:assert/strict";
import test from "node:test";
import { clampProgress, createWishlistItemWriter, goalsInProgress, parseExactProgress, progressForKey, stepProgress, wishlistCountLine, wishlistDate, wishlistEmptyText, wishlistFilters, wishlistFinishedText, wishlistMatchesFilter, wishlistMeta, wishlistOrder, wishlistQueryAction, wishlistRemove, wishlistSetAsideText, wishlistUpdatePayload, wishlistUpsert, wishlistWhen } from "../lib/wishlist";
import { readFileSync } from "node:fs";
import { WishlistRow, type WishlistRowActions } from "../features/wishlist/wishlist-row";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { WishlistItem } from "../lib/types";

const item: WishlistItem = {
  id: 7, title: "Trip", notes: "Notes", category: "Travel", progress: 35,
  startsOn: "2026-09-01", endsOn: "2026-09-30", completedAt: null,
  droppedAt: null, state: "active", createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z"
};

test("wishlist update sends only accepted fields and applies terminal changes", () => {
  assert.deepEqual(wishlistUpdatePayload(item, { completedAt: "2026-09-07T00:00:00.000Z", id: 99, state: "dropped" } as never), {
    title: "Trip", notes: "Notes", category: "Travel", progress: 35,
    startsOn: "2026-09-01", endsOn: "2026-09-30",
    completedAt: "2026-09-07T00:00:00.000Z", droppedAt: null
  });
});

test("terminal changes cannot send both completed and dropped timestamps", () => {
  assert.throws(() => wishlistUpdatePayload({ ...item, droppedAt: "2026-09-06T00:00:00.000Z" }, { completedAt: "2026-09-07T00:00:00.000Z" }), /cannot be both done and set aside/);
});

test("active tab includes the three nonterminal states", () => {
  for (const state of ["active", "upcoming", "overdue"]) {
    assert.equal(wishlistMatchesFilter({ ...item, state }, "active"), true);
  }
  for (const state of ["complete", "dropped"]) {
    assert.equal(wishlistMatchesFilter({ ...item, state }, "active"), false);
  }
  for (const state of ["active", "upcoming", "overdue", "complete", "dropped"]) {
    assert.equal(wishlistMatchesFilter({ ...item, state }, "all"), true);
    assert.equal(wishlistMatchesFilter({ ...item, state }, "complete"), state === "complete");
    assert.equal(wishlistMatchesFilter({ ...item, state }, "dropped"), state === "dropped");
  }
});

test("successful writes and deletion reconcile the list without a refresh", () => {
  const completed = { ...item, completedAt: "2026-09-07T00:00:00.000Z", state: "complete" };
  assert.deepEqual(wishlistUpsert([item], completed), [completed]);
  assert.deepEqual(wishlistUpsert([], completed), [completed]);
  assert.deepEqual(wishlistRemove([completed], item.id), []);
});

test("new query opens before list load and empty item query stabilizes", () => {
  assert.deepEqual(wishlistQueryAction("1", null, null), { focusId: "add", openNew: true });
  assert.deepEqual(wishlistQueryAction(null, "", null), { focusId: "wishlist-filter-all", openNew: false });
  assert.equal(wishlistQueryAction(null, "7", null), null);
  assert.deepEqual(wishlistQueryAction(null, "7", [item]), { focusId: "wishlist-item-7", openNew: false });
});

test("same-item terminal writes follow click order and use the latest response", async () => {
  let completeWrite: ((saved: WishlistItem) => void) | undefined;
  const calls: { id: number; payload: object }[] = [];
  const writer = createWishlistItemWriter(async (id, payload) => {
    calls.push({ id, payload });
    if (calls.length === 1) return new Promise<WishlistItem>((resolve) => { completeWrite = resolve; });
    return { ...item, ...payload, state: "dropped" };
  });
  const completedAt = "2026-09-07T00:00:00.000Z";
  const droppedAt = "2026-09-08T00:00:00.000Z";
  const first = writer(item, { completedAt, droppedAt: null });
  const second = writer(item, { completedAt: null, droppedAt });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  completeWrite?.({ ...item, completedAt, state: "complete" });
  await first;
  const final = await second;
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].payload, wishlistUpdatePayload({ ...item, completedAt, state: "complete" }, { completedAt: null, droppedAt }));
  assert.equal(final.state, "dropped");
});

test("a write after an earlier one has landed starts from the saved item, not a stale copy", async () => {
  const calls: { id: number; payload: ReturnType<typeof wishlistUpdatePayload> }[] = [];
  let clock = 0;
  const writer = createWishlistItemWriter(async (id, payload) => {
    calls.push({ id, payload });
    clock += 1;
    return { ...item, ...payload, updatedAt: `2026-09-09T00:00:0${clock}.000Z` };
  });
  const stale = { ...item, progress: 75, updatedAt: "2026-09-09T00:00:00.000Z" };
  await writer(stale, { progress: 100, completedAt: "2026-09-09T00:00:00.000Z", droppedAt: null });
  await writer(stale, { completedAt: null, droppedAt: null });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].payload.progress, 100);
  const fresher = { ...item, progress: 40, updatedAt: "2026-09-10T00:00:00.000Z" };
  await writer(fresher, { title: "Renamed" });
  assert.equal(calls[2].payload.progress, 40);
});

test("goalsInProgress orders overdue, active by endsOn, upcoming by startsOn, and drops complete and dropped", () => {
  const g = (id: number, state: string, startsOn: string, endsOn: string) => ({ ...item, id, state, startsOn, endsOn });
  const items = [
    g(1, "upcoming", "2026-12-05", "2026-12-31"),
    g(2, "complete", "2026-09-01", "2026-09-02"),
    g(3, "active", "2026-09-01", "2026-10-30"),
    g(4, "overdue", "2026-08-01", "2026-09-10"),
    g(5, "dropped", "2026-09-01", "2026-09-02"),
    g(6, "active", "2026-09-01", "2026-10-15"),
    g(7, "upcoming", "2026-11-20", "2026-12-31"),
    g(8, "overdue", "2026-07-01", "2026-09-10"),
    g(9, "active", "2026-09-05", "2026-10-15"),
    g(10, "overdue", "2026-07-01", "2026-09-01"),
    g(11, "upcoming", "2026-11-20", "2026-11-25")
  ];
  assert.deepEqual(goalsInProgress(items).map((x) => x.id), [10, 4, 8, 6, 9, 3, 7, 11, 1]);
});

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const noop = () => undefined;
const actions: WishlistRowActions = { onToggle: noop, onProgress: noop, onOpenExact: noop, onComplete: noop, onSetAside: noop, onBringBack: noop, onEdit: noop, onExtend: noop };
const today = "2026-12-02";
const row = (over: Partial<WishlistItem> = {}, props: { progress?: number; showGlyph?: boolean; open?: boolean } = {}) => {
  const value = { ...item, title: "Run 5 km", notes: "Three runs a week.", category: "Health", progress: 80, startsOn: "2026-10-01", endsOn: "2026-12-20", ...over };
  return renderToStaticMarkup(createElement(WishlistRow, { item: value, today, progress: props.progress ?? value.progress, showGlyph: props.showGlyph ?? false, open: props.open ?? false, busy: false, actions }));
};

test("filters are four segments mapping to the existing statuses", () => {
  assert.deepEqual(wishlistFilters, [
    { filter: "all", label: "All" }, { filter: "active", label: "Working on" },
    { filter: "complete", label: "Done" }, { filter: "dropped", label: "Set aside" }
  ]);
});

test("filtered empty text is friendly per tab and the count line names the order", () => {
  assert.match(wishlistEmptyText("active"), /^Nothing on the go right now\./);
  assert.match(wishlistEmptyText("complete"), /^Nothing finished yet\./);
  assert.match(wishlistEmptyText("dropped"), /bring them back/);
  assert.equal(wishlistCountLine("active", 4), "4 goals, soonest end first");
  assert.equal(wishlistCountLine("active", 1), "1 goal, soonest end first");
  assert.equal(wishlistCountLine("active", 5, 1), "5 goals, 1 past its end date");
  assert.equal(wishlistCountLine("active", 5, 2), "5 goals, 2 past their end date");
  assert.equal(wishlistCountLine("all", 6, 1), "6 goals");
  assert.equal(wishlistCountLine("all", 6), "6 goals");
  assert.equal(wishlistCountLine("complete", 1), "1 goal finished, latest first");
  assert.equal(wishlistCountLine("dropped", 2), "2 goals set aside");
});

test("working goals sort soonest end first; All lists working, then done, then set aside", () => {
  const g = (id: number, state: string, endsOn: string, extra: Partial<WishlistItem> = {}) => ({ ...item, id, state, endsOn, ...extra });
  const items = [
    g(1, "active", "2027-02-28"), g(2, "complete", "2026-06-30", { completedAt: "2026-06-20T00:00:00.000Z" }),
    g(3, "overdue", "2026-11-01"), g(4, "dropped", "2026-05-31", { droppedAt: "2026-04-01T00:00:00.000Z" }),
    g(5, "upcoming", "2026-12-20"), g(6, "complete", "2026-03-01", { completedAt: "2026-08-01T00:00:00.000Z" })
  ];
  assert.deepEqual(wishlistOrder(items, "active").map((x) => x.id), [3, 5, 1]);
  assert.deepEqual(wishlistOrder(items, "complete").map((x) => x.id), [6, 2]);
  assert.deepEqual(wishlistOrder(items, "dropped").map((x) => x.id), [4]);
  assert.deepEqual(wishlistOrder(items, "all").map((x) => x.id), [3, 5, 1, 6, 2, 4]);
});

test("the stepper moves in steps of 5, keys move 5 and 25, and values stay within 0 to 100", () => {
  assert.equal(stepProgress(80, 5), 85);
  assert.equal(stepProgress(80, -5), 75);
  assert.equal(stepProgress(37, 5), 40);
  assert.equal(stepProgress(37, -5), 35);
  assert.equal(stepProgress(100, 5), 100);
  assert.equal(stepProgress(0, -5), 0);
  assert.equal(progressForKey(40, "ArrowUp"), 50);
  assert.equal(progressForKey(40, "ArrowRight"), 50);
  assert.equal(progressForKey(40, "ArrowDown"), 30);
  assert.equal(progressForKey(40, "ArrowLeft"), 30);
  assert.equal(progressForKey(40, "PageUp"), 50);
  assert.equal(progressForKey(40, "PageDown"), 25);
  assert.equal(progressForKey(90, "PageUp"), 100);
  assert.equal(progressForKey(10, "PageDown"), 0);
  assert.equal(progressForKey(40, "Home"), 0);
  assert.equal(progressForKey(40, "End"), 100);
  assert.equal(progressForKey(40, "Enter"), null);
  assert.equal(clampProgress(140), 100);
  assert.equal(clampProgress(-3), 0);
});

test("the exact field accepts whole numbers from 0 to 100", () => {
  assert.equal(parseExactProgress("42"), 42);
  assert.equal(parseExactProgress(" 100% "), 100);
  assert.equal(parseExactProgress("0"), 0);
  for (const bad of ["", "101", "-5", "4.5", "abc"]) assert.equal(parseExactProgress(bad), null, bad);
});

test("dates show the year only when it is not this year", () => {
  assert.equal(wishlistDate("2026-12-20", today), "20 Dec");
  assert.equal(wishlistDate("2027-02-28", today), "28 Feb 2027");
  assert.equal(wishlistDate("2025-01-01", today), "1 Jan 2025");
  assert.equal(wishlistDate("bad", today), "bad");
  assert.equal(wishlistMeta({ ...item, category: "Health", startsOn: "2026-10-01" }, today), "Health · from 1 Oct");
  assert.equal(wishlistMeta({ ...item, category: "Uncategorized", startsOn: "2026-10-01" }, today), "From 1 Oct");
  assert.equal(wishlistMeta({ ...item, category: "", startsOn: "2025-10-01" }, today), "From 1 Oct 2025");
});

test("the end column says Ends, Ended, Finished in or Set aside at", () => {
  assert.equal(wishlistWhen({ ...item, state: "active", endsOn: "2026-12-20" }, today), "Ends 20 Dec");
  assert.equal(wishlistWhen({ ...item, state: "upcoming", endsOn: "2027-04-30" }, today), "Ends 30 Apr 2027");
  assert.equal(wishlistWhen({ ...item, state: "overdue", endsOn: "2026-11-01" }, today), "Ended 1 Nov");
  assert.equal(wishlistWhen({ ...item, state: "complete", completedAt: "2026-06-15T12:00:00" }, today), "Finished in June 2026");
  assert.equal(wishlistWhen({ ...item, state: "dropped", progress: 20 }, today), "Set aside at 20%");
  assert.equal(wishlistFinishedText(null), "Finished");
  assert.equal(wishlistSetAsideText(0), "Set aside at 0%");
});

test("a working row has the bar, a 44px stepper, the percent and Ends, and no completion control", () => {
  const html = row();
  assert.match(html, /<article id="wishlist-item-7" tabindex="-1" aria-labelledby="wishlist-heading-7"/);
  assert.match(html, /<h2 id="wishlist-heading-7"[^>]*>Run 5 km<\/h2>/);
  assert.ok(html.includes("Health · from 1 Oct"));
  assert.ok(html.includes("Ends 20 Dec"));
  assert.match(html, /role="group" aria-label="Progress for Run 5 km"/);
  assert.match(html, /aria-label="10 percent less" aria-disabled="false"/);
  assert.match(html, /aria-label="10 percent more" aria-disabled="false"/);
  assert.match(html, /aria-label="80%, set an exact percent"[^>]*>80%<\/button>/);
  assert.match(html, /--progress:80%/);
  assert.match(html, /aria-expanded="false"[^>]*>.*Actions for Run 5 km/);
  assert.ok(!html.includes('type="checkbox"'));
  assert.ok(!html.includes("Mark complete"));
  assert.ok(!html.includes("glyph"));
  assert.ok(!/Behind|On track|Dropped/.test(html));
});

test("the stepper is disabled with aria-disabled at 0 and 100, and 100 offers Mark complete in the row", () => {
  assert.match(row({}, { progress: 0 }), /aria-label="10 percent less" aria-disabled="true"/);
  const full = row({}, { progress: 100 });
  assert.match(full, /aria-label="10 percent more" aria-disabled="true"/);
  assert.match(full, /Mark complete<span class="visually-hidden"> Run 5 km<\/span>/);
});

test("a working goal past its end date says so and offers to extend it; others do not", () => {
  const late = row({ state: "overdue", endsOn: "2026-11-30" });
  assert.match(late, /Past its end date<\/span><span>Ended 30 Nov<\/span>/);
  assert.ok(!late.includes("Extend end date"));
  assert.match(row({ state: "overdue", endsOn: "2026-11-30" }, { open: true }), /Extend end date<span class="visually-hidden"> Run 5 km<\/span>/);
  const open = row({}, { open: true });
  assert.ok(!open.includes("Past its end date"));
  assert.ok(!open.includes("Extend end date"));
});

test("only the All tab shows a status glyph, with its label for screen readers and no hit area", () => {
  const html = row({}, { showGlyph: true });
  assert.match(html, /data-glyph="true"/);
  assert.match(html, /<span class="glyph"><svg[^>]*aria-hidden="true"[^]*?<span class="visually-hidden">Working on<\/span><\/span>/);
  assert.ok(!/<(?:button|input)[^>]*glyph/.test(html));
  assert.match(row({ state: "complete", completedAt: "2026-06-15T12:00:00" }, { showGlyph: true }), /visually-hidden">Done</);
  assert.match(row({ state: "dropped", droppedAt: "2026-06-15T12:00:00" }, { showGlyph: true }), /visually-hidden">Set aside</);
});

test("the open row holds the note, quick choices, the exact field and the actions", () => {
  const html = row({}, { open: true });
  assert.match(html, /data-open="true"/);
  assert.match(html, /aria-expanded="true" aria-controls="wishlist-panel-7"/);
  assert.match(html, /<div id="wishlist-panel-7" class="panel"><p class="fullNote">Three runs a week\.<\/p>/);
  for (const value of [25, 50, 75, 100]) assert.match(html, new RegExp(`aria-pressed="false"[^>]*>${value}%</button>`));
  assert.match(html, /<label for="wishlist-exact-7" class="field-label">Set an exact percent<\/label>/);
  assert.match(html, /id="wishlist-exact-7" type="number"[^>]*min="0" max="100"/);
  for (const label of ["Mark complete", "Set aside", "Edit"]) assert.ok(html.includes(`${label}<span class="visually-hidden"> Run 5 km</span>`), label);
  assert.ok(!html.includes("Bring back"));
  assert.equal((row({}, { open: true, progress: 100 }).match(/Mark complete<span/g) ?? []).length, 1);
  assert.match(row({}, { open: true, progress: 50 }), /aria-pressed="true"[^>]*>50%<\/button>/);
});

test("done and set-aside rows read Finished in and Set aside at, with Bring back and Edit", () => {
  const done = row({ state: "complete", progress: 100, completedAt: "2026-06-15T12:00:00" }, { open: true });
  assert.ok(done.includes("Finished in June 2026"));
  assert.ok(!done.includes('aria-label="Progress for'));
  assert.ok(done.includes('Bring back<span class="visually-hidden"> Run 5 km</span>'));
  assert.ok(done.includes('Edit<span class="visually-hidden"> Run 5 km</span>'));
  assert.ok(!done.includes("Set an exact percent"));
  assert.ok(!done.includes("Mark complete"));
  const aside = row({ state: "dropped", progress: 20, droppedAt: "2026-06-15T12:00:00" });
  assert.ok(aside.includes("Set aside at 20%"));
  assert.match(aside, /data-group="dropped"/);
});

test("the page keeps its API calls, one ink primary, the welcome, the shared Saved status and Undo", () => {
  const page = src("features/wishlist/wishlist-page.tsx");
  for (const call of ['api<WishlistItem[]>("/api/wishlist"', "api<WishlistItem>(`/api/wishlist/${id}`", 'method: "PUT"', "api<null>(`/api/wishlist/${deleting.id}`, { method: \"DELETE\" })"]) assert.ok(page.includes(call), call);
  assert.equal(page.match(/className="primary"/g)?.length, 1);
  assert.ok(page.includes("{!empty && addButton}"));
  assert.ok(page.includes("Add a goal</button>"));
  assert.ok(page.includes("Start with one thing you would like to do"));
  assert.ok(page.includes("wishlistStarters.map"));
  assert.ok(page.includes("Done and set-aside goals are under their own tabs, ready to bring back."));
  assert.ok(page.includes('role="tablist" aria-label="Wishlist status"'));
  assert.ok(page.includes("const saveDelay = 600;"));
  assert.equal(page.match(/role="status" className=\{styles\.saved\}/g)?.length, 1);
  assert.ok(page.includes('id="wishlist-undo"'));
  assert.ok(page.includes("wishlistEmptyText(filter)"));
  assert.ok(!page.includes("StatusPill"));
  const dialog = src("features/wishlist/wishlist-dialog.tsx");
  for (const text of ["Edit goal", "New goal", "Save changes", "Add goal", "Delete goal", '<option value="dropped">Set aside</option>', '<option value="completed">Done</option>', '<option value="active">Working on</option>']) assert.ok(dialog.includes(text), text);
  assert.ok(dialog.includes('api<WishlistItem>("/api/wishlist", {'));
});

test("a new goal starts today and ends three months later, on the same day of the month or the month's last day", async () => {
  const { goalEndsOn, newGoalDates } = await import("../lib/wishlist");
  assert.deepEqual(newGoalDates("2026-12-08"), { startsOn: "2026-12-08", endsOn: "2027-03-08" });
  assert.equal(goalEndsOn("2026-11-30"), "2027-02-28");
  assert.equal(goalEndsOn("2027-11-30"), "2028-02-29");
  assert.equal(goalEndsOn("2026-01-31"), "2026-04-30");
  assert.equal(goalEndsOn("2026-08-31"), "2026-11-30");
  assert.equal(goalEndsOn("2026-10-01"), "2027-01-01");
  assert.equal(goalEndsOn("not a date"), "not a date");
  const { startsOn, endsOn } = newGoalDates("2026-12-08");
  assert.equal(wishlistWhen({ ...item, startsOn, endsOn, state: "active" }, "2026-12-09"), "Ends 8 Mar 2027");
  assert.deepEqual(goalsInProgress([{ ...item, startsOn, endsOn, state: "active" }]).map((goal) => goal.endsOn), ["2027-03-08"]);
});
