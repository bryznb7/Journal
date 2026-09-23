import assert from "node:assert/strict";
import test from "node:test";
import { wishlistMatchesFilter, wishlistUpdatePayload } from "../lib/wishlist";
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
