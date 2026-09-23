import assert from "node:assert/strict";
import test from "node:test";
import { createWishlistItemWriter, wishlistMatchesFilter, wishlistQueryAction, wishlistRemove, wishlistUpdatePayload, wishlistUpsert } from "../lib/wishlist";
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
