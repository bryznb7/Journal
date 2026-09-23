import assert from "node:assert/strict";
import test from "node:test";
import { createSettingsSaver } from "../lib/settings";
import type { Settings } from "../lib/types";

const initial: Settings = { appearanceMode: "system", accentColor: "green", birthDate: null };

test("rapid settings choices remain optimistic and save in order", async () => {
  const requests: Settings[] = [];
  const resolves: ((value: Settings) => void)[] = [];
  const applied: Settings[] = [];
  const saver = createSettingsSaver({ initial, save: (next) => { requests.push(next); return new Promise((resolve) => resolves.push(resolve)); }, apply: (next) => applied.push(next), onError: () => {} });
  const first = saver.update({ appearanceMode: "dark" });
  const second = saver.update({ accentColor: "blue" });
  assert.deepEqual(saver.current(), { appearanceMode: "dark", accentColor: "blue", birthDate: null });
  assert.equal(requests.length, 0);
  await Promise.resolve();
  assert.equal(requests.length, 1);
  resolves[0](requests[0]);
  await first;
  assert.deepEqual(saver.current(), { appearanceMode: "dark", accentColor: "blue", birthDate: null });
  await Promise.resolve();
  assert.equal(requests.length, 2);
  resolves[1](requests[1]);
  await second;
  assert.deepEqual(applied.at(-1), requests[1]);
});

test("failed latest choice rolls back to last confirmed server settings", async () => {
  const applied: Settings[] = [];
  const errors: string[] = [];
  let request = 0;
  const saver = createSettingsSaver({ initial, save: async (next) => {
    if (++request === 2) throw new Error("failed");
    return next;
  }, apply: (next) => applied.push(next), onError: (error) => errors.push(error.message) });
  await saver.update({ appearanceMode: "dark" });
  await saver.update({ accentColor: "blue" });
  assert.deepEqual(saver.current(), { ...initial, appearanceMode: "dark" });
  assert.deepEqual(applied.at(-1), saver.current());
  assert.deepEqual(errors, ["failed"]);
});

test("failure of an older choice cannot roll back a newer optimistic choice", async () => {
  let rejectFirst: (error: Error) => void = () => {};
  const errors: string[] = [];
  const saver = createSettingsSaver({ initial, save: (next) => next.appearanceMode === "dark" && next.accentColor === "green"
    ? new Promise((_, reject) => { rejectFirst = reject; })
    : Promise.resolve(next), apply: () => {}, onError: (error) => errors.push(error.message) });
  const first = saver.update({ appearanceMode: "dark" });
  const second = saver.update({ accentColor: "blue" });
  await Promise.resolve();
  rejectFirst(new Error("old failure"));
  await Promise.all([first, second]);
  assert.deepEqual(saver.current(), { appearanceMode: "dark", accentColor: "blue", birthDate: null });
  assert.deepEqual(errors, []);
});
