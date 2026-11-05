import assert from "node:assert/strict";
import test from "node:test";
import { goalsCompletedIn, goalsDue, weekdayName, weekSummary } from "../lib/review";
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

test("weekdayName follows Go time.Weekday, Sunday first", () => {
  assert.equal(weekdayName(0), "Sunday");
  assert.equal(weekdayName(1), "Monday");
  assert.equal(weekdayName(6), "Saturday");
});
