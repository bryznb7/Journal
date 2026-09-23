import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSettingsSaver, createTypeRenamer, restoreAndReload } from "../lib/settings";
import type { Settings, ThoughtType } from "../lib/types";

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

test("page and topbar choices share order and reject a delayed initial read", async () => {
  const requests: string[] = [];
  const resolves: ((value: Settings) => void)[] = [];
  const applied: Settings[] = [];
  const saver = createSettingsSaver({ initial, save: (next) => {
    requests.push(`page:${next.accentColor}`);
    return new Promise((resolve) => resolves.push(resolve));
  }, apply: (next) => applied.push(next), onError: () => {} });
  const initialReadVersion = saver.version();
  const page = saver.update({ accentColor: "blue" });
  const topbar = saver.update({ appearanceMode: "dark" }, async (next) => {
    requests.push(`topbar:${next.appearanceMode}`);
    return next;
  });
  assert.equal(saver.accept(initial, initialReadVersion), false);
  await Promise.resolve();
  assert.deepEqual(requests, ["page:blue"]);
  resolves[0]({ ...initial, accentColor: "blue" });
  await Promise.all([page, topbar]);
  assert.deepEqual(requests, ["page:blue", "topbar:dark"]);
  assert.deepEqual(saver.current(), { ...initial, accentColor: "blue", appearanceMode: "dark" });
  assert.deepEqual(applied.at(-1), saver.current());
});

test("a read started during a pending choice cannot replace its later confirmation", async () => {
  let resolve: (value: Settings) => void = () => {};
  const saver = createSettingsSaver({ initial, save: () => new Promise((done) => { resolve = done; }), apply: () => {}, onError: () => {} });
  const save = saver.update({ appearanceMode: "dark" });
  const readVersion = saver.version();
  await Promise.resolve();
  assert.equal(saver.accept(initial, readVersion), false);
  resolve({ ...initial, appearanceMode: "dark" });
  await save;
  assert.equal(saver.accept(initial, readVersion), false);
  assert.equal(saver.current().appearanceMode, "dark");
});

test("successful restore with failed reload locks stale controls; retry never reposts", async () => {
  let posts = 0;
  let staleControls = true;
  let reloads = 0;
  const saver = createSettingsSaver({ initial, save: async (next) => next, apply: () => {}, onError: () => {} });
  const errors: string[] = [];
  await restoreAndReload(
    async () => { posts++; return { dailyEntries: 1, thoughtTypes: 2, thoughts: 3, wishlistItems: 4 }; },
    () => { saver.suspend(); staleControls = false; },
    async () => { reloads++; throw new Error("reload failed"); },
    (error) => errors.push(error.message)
  );
  assert.equal(saver.isSuspended(), true);
  assert.equal(staleControls, false);
  await saver.update({ appearanceMode: "dark" });
  assert.deepEqual(saver.current(), initial);
  assert.deepEqual(errors, ["reload failed"]);
  saver.resume({ ...initial, appearanceMode: "light" });
  assert.equal(posts, 1);
  assert.equal(reloads, 1);
  assert.equal(saver.isSuspended(), false);
});

test("same-type rename is single flight and row remains pending until completion", async () => {
  let resolve: (value: ThoughtType) => void = () => {};
  const requests: string[] = [];
  const renamer = createTypeRenamer((name) => {
    requests.push(name);
    return new Promise((done) => { resolve = done; });
  });
  const first = renamer.rename("First");
  const second = renamer.rename("Second");
  assert.equal(renamer.pending(), true);
  assert.deepEqual(requests, ["First"]);
  assert.equal(await second, null);
  resolve({ id: 7, name: "First" });
  assert.deepEqual(await first, { id: 7, name: "First" });
  assert.equal(renamer.pending(), false);
});

test("settings page disables stale controls and pending rename rows", () => {
  const page = readFileSync(new URL("../features/settings/settings-page.tsx", import.meta.url), "utf8");
  assert.match(page, /suspendSettings\(\);\s+setSettingsReady\(false\);\s+setTypes\(null\)/);
  assert.match(page, /disabled=\{saving \|\| disabled\}/);
  assert.match(page, /requestAnimationFrame\(\(\) => input\.current\?\.focus\(\)\)/);
  assert.match(page, /disabled=\{!settingsReady \|\| settingsLocked \|\| restoring\}/);
  assert.match(page, /\(\) => load\(undefined, true\)/);
});
