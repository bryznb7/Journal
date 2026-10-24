import assert from "node:assert/strict";
import test from "node:test";
import { averageWritten, heatLevel, heatmapDays, lastDays, wordsByDate } from "../lib/activity";

test("heatLevel uses the real-writing thresholds", () => {
  const levels = [0, 1, 99, 100, 249, 250, 499, 500].map(heatLevel);
  assert.deepEqual(levels, [0, 1, 1, 2, 2, 3, 3, 4]);
});

test("heatmapDays covers 53 whole weeks from a Sunday and marks days after today", () => {
  const days = heatmapDays([], "2026-10-23");
  assert.equal(days.length, 371);
  assert.equal(new Date(`${days[0].date}T00:00:00Z`).getUTCDay(), 0);
  const today = days.find((day) => day.date === "2026-10-23")!;
  assert.equal(today.future, false);
  assert.equal(days.at(-1)!.date, "2026-10-24");
  assert.equal(days.at(-1)!.future, true);
  assert.ok(days.filter((day) => day.future).every((day) => day.date > "2026-10-23"));
});

test("heatmapDays carries the words of each activity day", () => {
  const days = heatmapDays([{ date: "2026-10-20", words: 120 }], "2026-10-23");
  assert.equal(days.find((day) => day.date === "2026-10-20")!.words, 120);
  assert.equal(wordsByDate([{ date: "2026-10-20", words: 120 }]).get("2026-10-20"), 120);
});

test("lastDays fills missing days with zero and always returns count days", () => {
  const days = lastDays([{ date: "2026-10-22", words: 80 }], "2026-10-23", 30);
  assert.equal(days.length, 30);
  assert.deepEqual(days.at(-2), { date: "2026-10-22", words: 80 });
  assert.deepEqual(days.at(-1), { date: "2026-10-23", words: 0 });
  assert.equal(days[0].date, "2026-09-24");
});

test("averageWritten is the mean over days with words, or zero", () => {
  assert.equal(averageWritten([]), 0);
  assert.equal(averageWritten([{ words: 0 }, { words: 100 }, { words: 201 }]), 151);
});
