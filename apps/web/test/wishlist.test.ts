import assert from "node:assert/strict";
import test from "node:test";
import { createWishlistItemWriter, goalStatus, goalsInProgress, wishlistMatchesFilter, wishlistQueryAction, wishlistRemove, wishlistUpdatePayload, wishlistUpsert, wishlistEmptyText } from "../lib/wishlist";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StatusPill } from "../components/status-pill";
import { icons } from "../components/icons";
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
  assert.throws(() => wishlistUpdatePayload({ ...item, droppedAt: "2026-09-06T00:00:00.000Z" }, { completedAt: "2026-09-07T00:00:00.000Z" }), /both completed and dropped/);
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

test("goalStatus follows server state", () => {
  const today = "2026-09-16";
  assert.deepEqual(goalStatus({ ...item, state: "complete" }, today), { label: "Completed", tone: "ok" });
  assert.deepEqual(goalStatus({ ...item, state: "overdue" }, today), { label: "Overdue", tone: "bad" });
  assert.deepEqual(goalStatus({ ...item, state: "dropped" }, today), { label: "Dropped", tone: "neutral" });
  assert.deepEqual(goalStatus({ ...item, state: "upcoming", startsOn: "2026-11-20" }, today), { label: "Starts Nov 20", tone: "neutral" });
  assert.deepEqual(goalStatus({ ...item, state: "mystery" }, today), { label: "mystery", tone: "neutral" });
});

test("active goals are On track within 10 points of expected", () => {
  const today = "2026-09-16";
  assert.deepEqual(goalStatus({ ...item, progress: 42 }, today), { label: "On track", tone: "ok" });
  assert.deepEqual(goalStatus({ ...item, progress: 41 }, today), { label: "Behind", tone: "warn" });
  assert.deepEqual(goalStatus({ ...item, progress: 0, startsOn: "2026-09-16", endsOn: "2026-09-16" }, today), { label: "On track", tone: "ok" });
  // before the start expected clamps to 0; after the end it clamps to 100
  assert.deepEqual(goalStatus({ ...item, progress: 0 }, "2026-08-01"), { label: "On track", tone: "ok" });
  assert.deepEqual(goalStatus({ ...item, progress: 90 }, "2027-01-01"), { label: "On track", tone: "ok" });
  assert.deepEqual(goalStatus({ ...item, progress: 89 }, "2027-01-01"), { label: "Behind", tone: "warn" });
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
  assert.deepEqual(goalsInProgress(items, "2026-09-16").map((x) => x.id), [10, 4, 8, 6, 9, 3, 7, 11, 1]);
});

test("StatusPill renders visible text and its tone", () => {
  const html = renderToStaticMarkup(createElement(StatusPill, { status: { label: "Behind", tone: "warn" } }));
  assert.match(html, /pill status is-warn/);
  assert.match(html, /<svg/);
  assert.match(html, /Behind/);
});

test("StatusPill picks an icon per tone and label", () => {
  const pill = (label: string, tone: "ok" | "neutral" | "bad") => renderToStaticMarkup(createElement(StatusPill, { status: { label, tone } }));
  const icon = (key: keyof typeof icons) => renderToStaticMarkup(icons[key]);
  assert.ok(pill("Dropped", "neutral").includes(icon("close")));
  assert.ok(pill("Starts Nov 20", "neutral").includes(icon("calendar")));
  assert.ok(pill("On track", "ok").includes(icon("check")));
  assert.ok(pill("Overdue", "bad").includes(icon("alert")));
  assert.notEqual(pill("Dropped", "neutral"), pill("Starts Nov 20", "neutral").replace("Starts Nov 20", "Dropped"));
});

test("AC-31 wishlist empty text", async () => {
  const { readFileSync } = await import("node:fs");
  assert.equal(wishlistEmptyText(0), "No wishlist items yet. Use Add item to save something you'd like to do, see or own.");
  assert.equal(wishlistEmptyText(3), "No items in this view.");
  const src = readFileSync(new URL("../features/wishlist/wishlist-page.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("wishlistEmptyText(items.length)"));
  assert.equal(src.match(/>Add item</g)?.length, 1);
  assert.ok(!src.includes("New item"));
});
