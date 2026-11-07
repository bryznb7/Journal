import assert from "node:assert/strict";
import test from "node:test";
import { backupPreview } from "../lib/backup";
import { countText } from "../features/settings/settings-page";

test("countText includes moods", () => {
  assert.equal(
    countText({ dailyEntries: 1, thoughtTypes: 1, thoughts: 2, wishlistItems: 3, moods: 0 }),
    "1 daily entries, 1 thought types, 2 thoughts, 3 wishlist items, 0 moods."
  );
});

test("backup preview requires four arrays and returns only their counts", () => {
  assert.deepEqual(backupPreview({ dailyEntries: [{}], thoughtTypes: [{}, {}], thoughts: [], wishlistItems: [{}, {}, {}], extra: [1] }), {
    dailyEntries: 1, thoughtTypes: 2, thoughts: 0, wishlistItems: 3, moods: 0
  });
  assert.equal(backupPreview({ dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: [], moods: [{}, {}] }).moods, 2);
  assert.equal(backupPreview({ dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: [], moods: null }).moods, 0);
  for (const value of [null, [], "backup", {}, { dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: null }]) {
    assert.throws(() => backupPreview(value), /all four data arrays/);
  }
});
