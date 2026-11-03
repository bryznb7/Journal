import assert from "node:assert/strict";
import test from "node:test";
import { mapLegacyHash } from "../lib/hash-redirect";

test("legacy hashes map only supported routes and parameters", () => {
  assert.equal(mapLegacyHash("#/dashboard"), "/dashboard");
  assert.equal(mapLegacyHash("#/journal/2026-09-07"), "/journal/2026-09-07");
  assert.equal(mapLegacyHash("#/thoughts/42"), "/thoughts/42");
  assert.equal(mapLegacyHash("#/wishlist?new=1"), "/wishlist?new=1");
  assert.equal(mapLegacyHash("#/wishlist?item=9"), "/wishlist?item=9");
  assert.equal(mapLegacyHash("#/wishlist?item=%5B"), "/wishlist");
  assert.equal(mapLegacyHash("#/journal/not-a-date"), null);
  assert.equal(mapLegacyHash("#/unknown"), null);
  assert.equal(mapLegacyHash(""), null);
});
