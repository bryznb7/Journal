import assert from "node:assert/strict";
import test from "node:test";
import { localDateString, localDayRange } from "../lib/dates";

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

