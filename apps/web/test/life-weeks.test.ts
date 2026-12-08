import assert from "node:assert/strict";
import test from "node:test";
import { AGE_LIMIT, ageOn, birthday, lifeRowLabel, lifeSummary, lifeWeeks, rowPaths, weekOf, weekSpan, type LifeWeeks } from "../lib/life-weeks";

const ready = (birthDate: string, today: string, dates: string[] = []): LifeWeeks => {
  const state = lifeWeeks(birthDate, today, dates);
  assert.equal(state.kind, "ready");
  return (state as { weeks: LifeWeeks }).weeks;
};
const days = (span: { start: string; end: string }) => (Date.parse(span.end) - Date.parse(span.start)) / 86_400_000 + 1;
const cells = (path: string) => path.split("M").length - 1;

test("a 29 February birthday falls on 28 February in common years and on 29 February in leap years", () => {
  assert.equal(birthday("2000-02-29", 1), "2001-02-28");
  assert.equal(birthday("2000-02-29", 4), "2004-02-29");
  assert.equal(birthday("2000-02-29", 100), "2100-02-28");
  assert.equal(birthday("1990-06-15", 36), "2026-06-15");
  assert.deepEqual(weekOf("2000-02-29", "2001-02-27"), { age: 0, week: 51 });
  assert.deepEqual(weekOf("2000-02-29", "2001-02-28"), { age: 1, week: 0 });
  assert.deepEqual(weekOf("2000-02-29", "2004-02-28"), { age: 3, week: 51 });
  assert.deepEqual(weekOf("2000-02-29", "2004-02-29"), { age: 4, week: 0 });
});

test("weeks start at each birthday and the last week of a year absorbs the one or two days left", () => {
  assert.deepEqual(weekOf("2001-03-01", "2001-03-07"), { age: 0, week: 0 });
  assert.deepEqual(weekOf("2001-03-01", "2001-03-08"), { age: 0, week: 1 });
  assert.deepEqual(weekSpan("2001-03-01", { age: 0, week: 1 }), { start: "2001-03-08", end: "2001-03-14" });
  assert.deepEqual(weekSpan("2001-03-01", { age: 0, week: 51 }), { start: "2002-02-21", end: "2002-02-28" });
  assert.equal(days(weekSpan("2001-03-01", { age: 0, week: 51 })), 8);
  assert.equal(days(weekSpan("2001-03-01", { age: 2, week: 51 })), 9);
  assert.deepEqual(weekOf("2001-03-01", "2002-02-28"), { age: 0, week: 51 });
  assert.equal(days(weekSpan("2000-02-29", { age: 3, week: 51 })), 9);
  for (let age = 0; age < 8; age += 1) {
    const total = Array.from({ length: 52 }, (_, week) => days(weekSpan("2000-02-29", { age, week }))).reduce((a, b) => a + b, 0);
    assert.equal(total, (Date.parse(birthday("2000-02-29", age + 1)) - Date.parse(birthday("2000-02-29", age))) / 86_400_000, `age ${age}`);
  }
});

test("today on a birthday is the first week of the new age, and a date before birth has no week", () => {
  assert.equal(ageOn("1990-06-15", "2026-06-15"), 36);
  assert.equal(ageOn("1990-06-15", "2026-06-14"), 35);
  assert.deepEqual(weekOf("1990-06-15", "2026-06-15"), { age: 36, week: 0 });
  assert.deepEqual(weekOf("1990-06-15", "2026-06-14"), { age: 35, week: 51 });
  assert.equal(weekOf("1990-06-15", "1990-06-14"), null);
  assert.equal(weekOf("1990-06-15", "1989-12-31"), null);
  const weeks = ready("1990-06-15", "2026-06-15");
  assert.deepEqual(weeks.current, { age: 36, week: 0 });
  assert.equal(weeks.lived, 36 * 52 + 1);
  const born = ready("2026-12-08", "2026-12-08");
  assert.deepEqual(born.current, { age: 0, week: 0 });
  assert.equal(born.lived, 1);
  assert.equal(lifeSummary(born), "You have lived 1 week. You have not written in any of them yet.");
  assert.equal(lifeSummary(ready("2026-12-08", "2026-12-08", ["2026-12-08"])), "You have lived 1 week. You wrote in it.");
});

test("the summary counts weeks begun and the weeks with writing once each, between birth and today", () => {
  const dates = ["1999-12-31", "2000-01-02", "2026-09-02", "2026-09-03", "2026-09-04", "2026-12-09", "2026-02-30", "2026-09-02"];
  const weeks = ready("2000-01-02", "2026-12-08", dates);
  assert.deepEqual(weeks.current, { age: 26, week: 48 });
  assert.equal(weeks.lived, 26 * 52 + 49);
  assert.equal(weeks.written, 3);
  assert.equal(lifeSummary(weeks), "You have lived 1,401 weeks. You wrote in 3 of them.");
  assert.equal(weeks.years.length, 27);
  assert.deepEqual(weeks.years[0], { age: 0, start: "2000-01-02", end: "2001-01-01", lived: 52, written: 1 });
  assert.deepEqual(weeks.years[26], { age: 26, start: "2026-01-02", end: "2027-01-01", lived: 49, written: 2 });
  assert.equal(weeks.years.reduce((sum, year) => sum + year.written, 0), weeks.written);
  assert.equal(weeks.years.reduce((sum, year) => sum + year.lived, 0), weeks.lived);
});

test("the grid draws 90 rows, whole decades past 89, and stops at 120 years", () => {
  assert.equal(ready("2000-01-02", "2026-12-08").rows, 90);
  assert.equal(ready("1937-01-01", "2026-12-08").rows, 90);
  assert.equal(ready("1936-01-01", "2026-12-08").rows, 100);
  assert.equal(ready("1906-12-09", "2026-12-08").rows, 120);
  assert.equal(ready("1906-12-09", "2026-12-08").current.age, AGE_LIMIT - 1);
  assert.deepEqual(lifeWeeks("1906-12-08", "2026-12-08", []), { kind: "beyond" });
});

test("a missing, unreal or future birth date draws nothing", () => {
  assert.deepEqual(lifeWeeks(null, "2026-12-08", []), { kind: "missing" });
  assert.deepEqual(lifeWeeks("", "2026-12-08", []), { kind: "missing" });
  assert.deepEqual(lifeWeeks("2001-02-29", "2026-12-08", []), { kind: "invalid" });
  assert.deepEqual(lifeWeeks("2026-12-09", "2026-12-08", []), { kind: "future" });
});

test("each row draws 52 cells: lived squares, written dots, the current week and the weeks to come", () => {
  const weeks = ready("2000-01-02", "2026-12-08", ["2000-01-02", "2026-09-02", "2026-12-08"]);
  const past = rowPaths(weeks, 0);
  assert.equal(cells(past.lived), 51);
  assert.equal(cells(past.written), 1);
  assert.ok(past.written.startsWith("M1 5a4 4"));
  assert.equal(past.ahead + past.now + past.nowWritten, "");
  const now = rowPaths(weeks, 26);
  assert.equal(cells(now.lived) + cells(now.written), 48);
  assert.equal(cells(now.written), 1);
  assert.equal(cells(now.now), 1);
  assert.equal(cells(now.nowWritten), 1);
  assert.ok(now.now.startsWith("M481.5 1.5"));
  assert.equal(cells(now.ahead), 3);
  const ahead = rowPaths(weeks, 89);
  assert.equal(cells(ahead.ahead), 52);
  assert.equal(ahead.lived + ahead.written + ahead.now, "");
});

test("each year row is named by its numbers", () => {
  const weeks = ready("2000-01-02", "2026-12-08", ["2000-01-02", "2026-09-02"]);
  assert.equal(lifeRowLabel(weeks, 0), "Age 0, 2 January 2000 to 1 January 2001: 52 weeks lived, you wrote in 1 of them.");
  assert.equal(lifeRowLabel(weeks, 1), "Age 1, 2 January 2001 to 1 January 2002: 52 weeks lived, you wrote in none of them.");
  assert.equal(lifeRowLabel(weeks, 26), "Age 26, this year, 2 January to 1 January 2027: 49 of 52 weeks lived, you wrote in 1 of them.");
  assert.equal(lifeRowLabel(weeks, 40), "Age 40, 2 January 2040 to 1 January 2041: weeks to come.");
});
