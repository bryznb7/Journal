import assert from "node:assert/strict";
import test from "node:test";
import { backupPreview } from "../lib/backup";

test("backup preview requires four arrays and returns only their counts", () => {
  assert.deepEqual(backupPreview({ dailyEntries: [{}], thoughtTypes: [{}, {}], thoughts: [], wishlistItems: [{}, {}, {}], extra: [1] }), {
    dailyEntries: 1, thoughtTypes: 2, thoughts: 0, wishlistItems: 3
  });
  for (const value of [null, [], "backup", {}, { dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: null }]) {
    assert.throws(() => backupPreview(value), /all four data arrays/);
  }
});
