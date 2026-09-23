import assert from "node:assert/strict";
import test from "node:test";
import { calendarMonthDays, dailyPrompt, isValidDate } from "../lib/dates";

test("calendar rejects impossible months", () => {
  for (const month of ["2026-00", "2026-13", "2026-9", "2026-09-01", "garbage"]) {
    assert.throws(() => calendarMonthDays(month), /Invalid calendar month/);
  }
});

test("calendar returns dates and weekdays, including leap February", () => {
  const days = calendarMonthDays("2024-02");
  assert.equal(days.length, 29);
  assert.deepEqual(days[0], { date: "2024-02-01", day: 1, weekday: 4 });
  assert.deepEqual(days[28], { date: "2024-02-29", day: 29, weekday: 4 });
});

test("date validation requires an exact real YYYY-MM-DD day", () => {
  assert.equal(isValidDate("2024-02-29"), true);
  for (const date of ["2026-02-29", "2026-04-31", "2026-00-01", "2026-1-01", "2026-09-07x"]) {
    assert.equal(isValidDate(date), false);
  }
});

test("daily prompt follows the legacy date rotation", () => {
  assert.equal(dailyPrompt("2026-09-07"), "What are you carrying with you today?");
});
