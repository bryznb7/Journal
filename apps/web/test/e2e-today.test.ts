import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { daysDuring, oneOf, pathDay } from "../e2e/today";

test("daysDuring gives both days when an action runs across midnight, one otherwise", async () => {
  const clock = [new Date(2026, 11, 7, 23, 59, 59, 900), new Date(2026, 11, 8, 0, 0, 1)];
  let calls = 0;
  const across = await daysDuring(async () => { calls += 1; }, () => clock.shift()!);
  assert.deepEqual(across, ["2026-12-07", "2026-12-08"]);
  assert.equal(calls, 1);
  const same = [new Date(2026, 11, 8, 10), new Date(2026, 11, 8, 10, 0, 5)];
  assert.deepEqual(await daysDuring(async () => {}, () => same.shift()!), ["2026-12-08"]);
});

test("oneOf matches any of the values exactly, and pathDay reads a date from a URL", () => {
  assert.ok(oneOf(["2026-12-07", "2026-12-08"]).test("2026-12-08"));
  assert.ok(!oneOf(["2026-12-07"]).test("2026-12-078"));
  assert.ok(oneOf([2025, 2026]).test("2025"));
  assert.ok(!oneOf(["a.b"]).test("axb"));
  assert.equal(pathDay("http://127.0.0.1:3000/journal/2026-12-08", "/journal/"), "2026-12-08");
  assert.equal(pathDay("http://127.0.0.1:3000/dashboard", "/journal/"), "");
});

test("e2e specs read today around the navigation that shows it, not once at the start", () => {
  const read = (name: string) => readFileSync(new URL(`../e2e/${name}`, import.meta.url), "utf8");
  const daybook = read("daybook.spec.ts");
  const focus = daybook.slice(daybook.indexOf('test("client navigation focuses each page h1"'), daybook.indexOf('test("Home is a spread'));
  assert.ok(!focus.includes("const today = localDateString();"));
  assert.match(focus, /daysDuring\(/);
  assert.ok(!/`\/journal\/\$\{localDateString\(\)\}\$`/.test(daybook));
  assert.ok(!/reviewYear\(today\)/.test(daybook));
  assert.match(read("life.spec.ts"), /const state = lifeWeeks\(backup\.settings\.birthDate, shownToday,/);
});
