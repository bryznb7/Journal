import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { createSettingsSaver, createTypeRenamer, restoreAndReload } from "../lib/settings";
import type { Settings, ThoughtType } from "../lib/types";
import { appearanceValue, categoryFromHash, dateParts, defaultCategory, devicesValue, longDate, partsDate, parseTime, reminderValue, showTime, twoFactorValue } from "../features/settings/settings-model";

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

test("restore locks new settings writes before draining the existing queue and unlocks after a failed POST", async () => {
  let finishFirst: (saved: Settings) => void = () => {};
  const writes: Settings[] = [];
  const saver = createSettingsSaver({ initial, save: (next) => {
    writes.push(next);
    return new Promise((resolve) => { finishFirst = resolve; });
  }, apply: () => {}, onError: () => {} });
  const first = saver.update({ accentColor: "blue" });
  await Promise.resolve();
  saver.lock();
  const drain = saver.idle();
  await saver.update({ appearanceMode: "dark" });
  assert.equal(writes.length, 1);
  finishFirst({ ...initial, accentColor: "blue" });
  await Promise.all([first, drain]);
  await saver.update({ appearanceMode: "dark" });
  assert.equal(writes.length, 1);
  assert.deepEqual(saver.current(), { ...initial, accentColor: "blue" });
  saver.unlock();
  const next = saver.update({ appearanceMode: "dark" });
  await Promise.resolve();
  assert.equal(writes.length, 2);
  finishFirst({ ...initial, appearanceMode: "dark", accentColor: "blue" });
  await next;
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
  assert.equal(saver.recover({ ...initial, appearanceMode: "light" }, saver.beginRecovery()), true);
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

test("settings page disables stale controls and type rows disable while renaming", () => {
  const page = readFileSync(new URL("../features/settings/settings-page.tsx", import.meta.url), "utf8");
  assert.match(page, /suspendSettings\(\);\s+setSettingsReady\(false\)/);
  assert.match(page, /disabled=\{!settingsReady \|\| settingsLocked \|\| restoring\}/);
  assert.match(page, /\(\) => load\(\)/);
  assert.doesNotMatch(page, /thought-types/, "thought types are managed from the Thoughts page");
  const types = readFileSync(new URL("../features/thoughts/thought-types-dialog.tsx", import.meta.url), "utf8");
  assert.match(types, /disabled=\{saving \|\| disabled\}/);
  assert.match(types, /requestAnimationFrame\(\(\) => input\.current\?\.focus\(\)\)/);
});

test("interrupted restore reload recovers on a later Settings mount only once", async () => {
  const restored: Settings = { appearanceMode: "light", accentColor: "plum", birthDate: "1990-04-12" };
  const old: Settings = { appearanceMode: "dark", accentColor: "green", birthDate: null };
  const applied: Settings[] = [];
  const saver = createSettingsSaver({ initial, save: async (next) => next, apply: (next) => applied.push(next), onError: () => {} });
  saver.suspend();
  const interruptedTicket = saver.beginRecovery();
  assert.equal(saver.isSuspended(), true);
  saver.beginRecovery();
  await assert.rejects(Promise.all([Promise.reject(new Error("reload failed")), Promise.resolve<ThoughtType[]>([])]), /reload failed/);
  assert.equal(saver.isSuspended(), true);
  const remountTicket = saver.beginRecovery();
  const [reloadedSettings, reloadedTypes] = await Promise.all([
    Promise.resolve(restored), Promise.resolve<ThoughtType[]>([{ id: 9, name: "Restored" }])
  ]);
  assert.equal(saver.recover(old, interruptedTicket), false);
  assert.equal(saver.recover(reloadedSettings, remountTicket), true);
  assert.equal(saver.recover(old, interruptedTicket), false);
  assert.deepEqual(saver.current(), restored);
  assert.deepEqual(reloadedTypes, [{ id: 9, name: "Restored" }]);
  assert.deepEqual(applied, [restored]);
  assert.equal(saver.isSuspended(), false);

  const page = readFileSync(new URL("../features/settings/settings-page.tsx", import.meta.url), "utf8");
  assert.match(page, /const recovering = settingsWriter\.isSuspended\(\)/);
  assert.match(page, /readSettings\(controller\.signal\)\.then\(showLoaded,/);
  assert.match(page, /loadingError && <div role="alert"[^>]*>[\s\S]*?load\(\)[\s\S]*?Retry settings/);
  assert.match(page, /api<Settings>\("\/api\/settings", \{ signal \}\)/);
});

test("settings page keeps the JSON backup controls and labels Markdown export as not restorable", () => {
  const page = readFileSync(new URL("../features/settings/settings-page.tsx", import.meta.url), "utf8");
  assert.ok(page.includes('accept=".json,application/json"'));
  assert.ok(page.includes("downloadJson(`nowment-${today}.json`, await openBackup(vault, doc))"));
  assert.ok(page.includes("sealBackup(vault, selectedBackup!)"));
  assert.ok(page.includes("cannot be restored"));
  assert.ok(!page.includes("unencrypted"));
});

test("one Settings page reads every pane, writing space and account, from the hash", () => {
  for (const key of ["appearance", "reminder", "life", "backup", "import", "markdown", "print", "profile", "security", "devices"]) assert.equal(categoryFromHash(`#${key}`), key);
  assert.equal(categoryFromHash(""), null);
  assert.equal(categoryFromHash("#sign-out"), null);
  assert.equal(defaultCategory, "appearance");
});

test("Account lives in Settings: /account redirects there and the menu has no second way in", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const config = read("next.config.ts");
  assert.match(config, /\{ source: "\/account", destination: "\/settings", permanent: false \}/);
  assert.match(config, /\{ source: "\/account\/manage\/:path\*", destination: "\/settings", permanent: false \}/);
  assert.ok(!existsSync(new URL("../app/(authenticated)/account", import.meta.url)), "no account route is left to render");
  assert.ok(!read("components/app-shell.tsx").includes("Account settings"));
  const frame = read("features/settings/settings-frame.tsx");
  assert.ok(!frame.includes("Link"), "every category is an anchor on this page");
  assert.ok(!frame.includes("signOut"), "sign out lives in the account menu only");
  assert.match(frame, /className=\{`panel \$\{styles\.list\}`\}/);
});

test("the print pane sits after the Markdown export and offers one primary that opens the print view", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const frame = read("features/settings/settings-frame.tsx");
  const pane = read("features/settings/print-pane.tsx");
  assert.ok(frame.indexOf('{ key: "markdown", label: "Download as text" }') < frame.indexOf('{ key: "print", label: "Print or save as PDF" }'));
  assert.match(read("features/settings/settings-page.tsx"), /\{open === "print" && <PrintPane \/>\}/);
  assert.equal(pane.match(/className="primary"/g)?.length, 1);
  assert.match(pane, /<button className="primary" type="submit">Open print view<\/button>/);
  assert.match(pane, /router\.push\(printHref\(result\.range\)\)/);
  for (const label of ["Which days", '"This year"', '"Last year"', '"Another year"', '"Choose dates"', 'legend="From"', 'legend="To"']) assert.ok(pane.includes(label), label);
  assert.match(pane, /partsDate\(from, today\), to: partsDate\(to, today\)/);
});

test("category rows show live values only when they are known", () => {
  assert.equal(appearanceValue("system"), "System");
  const reminder = { time: "21:30", timeZone: "Europe/London", devices: 1, thisDevice: true, publicKey: "k" };
  assert.equal(reminderValue(reminder), "21:30");
  assert.equal(reminderValue({ ...reminder, devices: 0 }), "Off");
  assert.equal(reminderValue({ ...reminder, publicKey: null }), null);
  assert.equal(reminderValue(null), null);
  assert.equal(twoFactorValue(true), "Two-factor on");
  assert.equal(twoFactorValue(null), null);
  assert.equal(devicesValue(1), "1 device");
  assert.equal(devicesValue(2), "2 devices");
  assert.equal(devicesValue(null), null);
});

test("reminder times are read as 24-hour or 12-hour times and echoed the way they were typed", () => {
  assert.equal(parseTime("21:30"), "21:30");
  assert.equal(parseTime("9:05"), "09:05");
  assert.equal(parseTime("2130"), "21:30");
  assert.equal(parseTime("21.30"), "21:30");
  for (const typed of ["9:30 pm", "9.30pm", "9:30PM", "9:30 p.m."]) assert.equal(parseTime(typed), "21:30", typed);
  assert.equal(parseTime("9 pm"), "21:00");
  assert.equal(parseTime("9pm"), "21:00");
  assert.equal(parseTime("12am"), "00:00");
  assert.equal(parseTime("12:15 pm"), "12:15");
  assert.equal(parseTime("7 am"), "07:00");
  for (const typed of ["24:00", "9:75", "9", "13pm", "0am", "21:30 pm", "nine"]) assert.equal(parseTime(typed), null, typed);
  assert.equal(showTime("21:30", "9.30pm"), "9:30 pm");
  assert.equal(showTime("00:05", "12:05 am"), "12:05 am");
  assert.equal(showTime("12:00", "12 pm"), "12:00 pm");
  assert.equal(showTime("21:30", "2130"), "21:30");
});

test("the birth date is entered as day, month and year and never after today", () => {
  assert.deepEqual(dateParts("1990-04-02"), { day: "2", month: "4", year: "1990" });
  assert.deepEqual(dateParts(null), { day: "", month: "", year: "" });
  assert.deepEqual(partsDate({ day: "2", month: "4", year: "1990" }, "2026-12-02"), { value: "1990-04-02" });
  assert.equal(partsDate({ day: "", month: "", year: "" }, "2026-12-02"), null);
  assert.ok("error" in (partsDate({ day: "2", month: "", year: "1990" }, "2026-12-02") ?? {}));
  assert.ok("error" in (partsDate({ day: "31", month: "2", year: "1990" }, "2026-12-02") ?? {}));
  assert.ok("error" in (partsDate({ day: "3", month: "12", year: "2026" }, "2026-12-02") ?? {}));
  assert.ok("error" in (partsDate({ day: "2", month: "4", year: "90" }, "2026-12-02") ?? {}));
  assert.equal(longDate("1990-04-02"), "2 April 1990");
});

test("Settings holds the account panes in one category list with a drill-down on phones and save on change", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const settings = read("features/settings/settings-page.tsx");
  const account = read("features/account/account-page.tsx");
  const frame = read("features/settings/settings-frame.tsx");
  const css = read("features/settings/settings-frame.module.css");
  assert.match(settings, /<SettingsFrame>/);
  assert.match(settings, /<AccountPanes open=\{open\} \/>/);
  assert.match(account, /export function AccountPanes\(\{ open \}: \{ open: CategoryKey \}\)/);
  assert.match(frame, /aria-label="Settings categories"/);
  assert.match(frame, /chosen \? styles\.detailOpen/);
  assert.match(frame, /className=\{styles\.back\}/);
  assert.match(css, /@media \(max-width: 767px\)[\s\S]*\.page:not\(\.detailOpen\) \.detail,\s*\.detailOpen \.list \{\s*display: none;/);
  assert.match(css, /@media \(max-width: 767px\)[\s\S]*\.row\[aria-current="page"\] \{\s*color: var\(--ink-2\);\s*background: transparent;/);
  for (const source of [settings, account, read("features/settings/reminder-card.tsx")]) {
    for (const label of ["Save name", "Save birth date", "Save reminder", 'type="time"', 'type="date"']) assert.ok(!source.includes(label), label);
  }
  assert.ok(!settings.includes('"danger"'), "Settings has no red buttons");
  assert.equal(account.match(/className="danger"/g)?.length, 2, "red only for deleting the account");
  assert.ok(account.indexOf('id="account-delete-heading"') > account.indexOf('id="account-name"'), "Delete account sits at the foot of Profile");
  assert.ok(!frame.includes("Delete account"), "the category list has no second way to delete the account");
});
