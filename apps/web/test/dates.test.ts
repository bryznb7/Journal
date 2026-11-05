import assert from "node:assert/strict";
import test from "node:test";
import { lifeWeeks, localDateString, localDayRange } from "../lib/dates";

test("localDayRange spans local midnights across a 23-hour DST day", () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    assert.deepEqual(localDayRange("2026-03-08"), { from: "2026-03-08T05:00:00.000Z", to: "2026-03-09T04:00:00.000Z" });
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("localDateString uses local calendar fields", () => {
  assert.equal(localDateString(new Date(2026, 8, 7, 23, 45)), "2026-09-07");
  assert.equal(localDateString(new Date(2026, 0, 1, 0, 15)), "2026-01-01");
});

test("lifeWeeks counts complete weeks and clamps outside the grid", () => {
  assert.equal(lifeWeeks("2026-09-01", "2026-09-07"), 0);
  assert.equal(lifeWeeks("2026-08-31", "2026-09-07"), 1);
  assert.equal(lifeWeeks("2026-09-08", "2026-09-07"), 0);
  assert.equal(lifeWeeks("1900-01-01", "2026-09-07"), 5200);
});
