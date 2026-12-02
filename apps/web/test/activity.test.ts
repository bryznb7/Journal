import assert from "node:assert/strict";
import test from "node:test";
import { lastDays, wordsByDate } from "../lib/activity";

test("wordsByDate maps each activity day to its words", () => {
  assert.equal(wordsByDate([{ date: "2026-10-20", words: 120 }]).get("2026-10-20"), 120);
});

test("lastDays fills missing days with zero and always returns count days", () => {
  const days = lastDays([{ date: "2026-10-22", words: 80 }], "2026-10-23", 30);
  assert.equal(days.length, 30);
  assert.deepEqual(days.at(-2), { date: "2026-10-22", words: 80 });
  assert.deepEqual(days.at(-1), { date: "2026-10-23", words: 0 });
  assert.equal(days[0].date, "2026-09-24");
});
