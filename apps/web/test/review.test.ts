import assert from "node:assert/strict";
import test from "node:test";
import { goalsCompletedIn, goalsDue, MOOD_LABELS, moodByMonth, moodByWeekday, weekdayName, weekSummary } from "../lib/review";
import type { WishlistItem } from "../lib/types";

test("weekSummary covers the last seven days oldest first", () => {
  const s = weekSummary(
    [
      { date: "2026-10-28", words: 99 },
      { date: "2026-11-04", words: 30 },
      { date: "2026-11-01", words: 20 },
    ],
    "2026-11-04",
  );
  assert.equal(s.days.length, 7);
  assert.equal(s.days[0].date, "2026-10-29");
  assert.equal(s.days[0].words, 0);
  assert.equal(s.days[6].date, "2026-11-04");
  assert.equal(s.daysWritten, 2);
  assert.equal(s.totalWords, 50);
});

const item = (id: number, endsOn: string, state: string) => ({ id, endsOn, state }) as WishlistItem;

test("goalsDue flags overdue, excludes finished and far items, sorts by endsOn", () => {
  const due = goalsDue(
    [
      item(1, "2026-11-10", "upcoming"),
      item(2, "2026-11-03", "active"),
      item(3, "2026-11-04", "active"),
      item(4, "2026-11-04", "complete"),
      item(5, "2026-11-04", "dropped"),
      item(6, "2026-11-11", "active"),
      item(7, "2026-10-01", "overdue"),
    ],
    "2026-11-04",
  );
  assert.deepEqual(
    due.map((d) => [d.item.id, d.overdue]),
    [[7, true], [2, true], [3, false], [1, false]],
  );
});

test("goalsCompletedIn counts only local-year completions", () => {
  const at = (y: number, m: number, d: number) => ({ completedAt: new Date(y, m, d).toISOString() }) as WishlistItem;
  const items = [at(2025, 11, 31), at(2026, 0, 1), at(2025, 0, 1), { completedAt: null } as WishlistItem];
  assert.equal(goalsCompletedIn(items, 2025), 2);
});

test("moodByWeekday orders Monday first and buckets by UTC weekday", () => {
  const days = moodByWeekday([{ date: "2026-11-08", mood: 2 }, { date: "2026-11-09", mood: 4 }]);
  assert.equal(days.length, 7);
  assert.deepEqual(days[0], { name: "Monday", short: "Mon", average: 4, days: 1 });
  assert.deepEqual(days[6], { name: "Sunday", short: "Sun", average: 2, days: 1 });
  for (const day of days.slice(1, 6)) assert.deepEqual([day.average, day.days], [null, 0]);
});

test("moodByMonth averages to one decimal with fixed English names", () => {
  const months = moodByMonth([{ date: "2026-11-01", mood: 3 }, { date: "2026-11-02", mood: 4 }, { date: "2026-11-30", mood: 4 }]);
  assert.equal(months.length, 12);
  assert.deepEqual(months[10], { name: "November", short: "Nov", average: 3.7, days: 3 });
  assert.equal(months[0].name, "January");
});

test("mood helpers return null averages for no rows", () => {
  assert.ok(moodByWeekday([]).every((day) => day.average === null));
  assert.ok(moodByMonth([]).every((month) => month.average === null));
});

test("MOOD_LABELS runs from Rough to Great", () => {
  assert.deepEqual(MOOD_LABELS, ["Rough", "Low", "Okay", "Good", "Great"]);
});

test("weekdayName follows Go time.Weekday, Sunday first", () => {
  assert.equal(weekdayName(0), "Sunday");
  assert.equal(weekdayName(1), "Monday");
  assert.equal(weekdayName(6), "Saturday");
});
