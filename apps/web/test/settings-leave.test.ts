import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { forgetOfflineUser } from "../lib/drafts";
import { createSettingsSaver } from "../lib/settings";
import { appearanceBody, rememberTheme, themeStillSaving, THEME_SAVE_WAIT_MS } from "../lib/theme";
import { flushOnLeave } from "../lib/thoughts";
import type { Settings } from "../lib/types";

const stored: Settings = { appearanceMode: "system", accentColor: "green", birthDate: null };
const settle = () => new Promise((resolve) => setImmediate(resolve));

function createWorld() {
  const server = { settings: stored };
  const device = new Map<string, string>();
  const storage = { getItem: (key: string) => device.get(key) ?? null, setItem: (key: string, value: string) => { device.set(key, value); }, removeItem: (key: string) => { device.delete(key); } };
  const sent: { body: Partial<Settings>; land(): Promise<void>; fail(): Promise<void> }[] = [];
  const clock = { now: 1_000_000 };

  const openPage = (userId = "7") => {
    let open = true;
    const unanswered = new Set<() => void>();
    const shown: string[] = [];
    const errors: string[] = [];
    const win = new Map<string, () => void>();
    const doc = new Map<string, () => void>();
    const listen = (handlers: Map<string, () => void>) => ({
      addEventListener: (type: string, handler: () => void) => { handlers.set(type, handler); },
      removeEventListener: (type: string) => { handlers.delete(type); }
    });
    const saver = createSettingsSaver({
      initial: stored,
      save: (next, appearanceOnly) => new Promise((resolve, reject) => {
        if (!open) return;
        const body = appearanceOnly ? appearanceBody(next) : next;
        const cutOff = () => reject(new TypeError("Failed to fetch"));
        unanswered.add(cutOff);
        sent.push({
          body,
          land: () => { unanswered.delete(cutOff); server.settings = { ...server.settings, ...body }; if (open) resolve(server.settings); return settle().then(() => {}); },
          fail: () => { unanswered.delete(cutOff); if (open) reject(new Error("offline")); return settle().then(() => {}); }
        });
      }),
      apply: (next, savingSince) => { shown.push(next.appearanceMode); rememberTheme(storage, next.appearanceMode, savingSince === null ? undefined : { userId, at: savingSince }); },
      onError: (error) => errors.push(error.message),
      stillSaving: () => themeStillSaving(storage, userId, clock.now),
      now: () => clock.now,
      stillOpen: () => open ? Promise.resolve() : new Promise(() => {})
    });
    const page = { visibilityState: "visible" as DocumentVisibilityState, ...listen(doc) };
    flushOnLeave(listen(win) as unknown as Window, page as unknown as Document, () => saver.flush());
    const hide = () => { page.visibilityState = "hidden"; doc.get("visibilitychange")!(); };
    return {
      saver, errors, hide,
      shown: () => shown.at(-1),
      load: () => saver.accept(server.settings, saver.version()),
      leave: () => {
        win.get("pagehide")!();
        open = false;
        for (const cutOff of unanswered) cutOff();
        hide();
        return settle();
      }
    };
  };
  return { server, device, storage, sent, clock, openPage };
}

test("a choice queued behind a slow save is sent once when the page is left", async () => {
  const world = createWorld();
  const page = world.openPage();
  void page.saver.update({ appearanceMode: "light" });
  void page.saver.update({ birthDate: "1990-04-12" });
  void page.saver.update({ appearanceMode: "dark" });
  await settle();
  assert.equal(world.sent.length, 1);
  await page.leave();
  assert.equal(world.sent.length, 2);
  for (const request of world.sent) await request.land();
  assert.deepEqual(world.server.settings, { appearanceMode: "dark", accentColor: "green", birthDate: "1990-04-12" });
});

test("leaving with nothing queued sends nothing more", async () => {
  const world = createWorld();
  const page = world.openPage();
  page.hide();
  assert.equal(world.sent.length, 0);
  void page.saver.update({ appearanceMode: "dark" });
  await settle();
  await page.leave();
  assert.equal(world.sent.length, 1);
});

test("a tab that is hidden and comes back still ends on the last choice when the saves land out of order", async () => {
  const world = createWorld();
  const page = world.openPage();
  void page.saver.update({ appearanceMode: "light" });
  const last = page.saver.update({ appearanceMode: "dark" });
  await settle();
  page.hide();
  assert.equal(world.sent.length, 2);
  await world.sent[1].land();
  await world.sent[0].land();
  assert.equal(world.server.settings.appearanceMode, "light");
  assert.equal(world.sent.length, 3);
  await world.sent[2].land();
  await last;
  assert.equal(world.server.settings.appearanceMode, "dark");
  assert.equal(page.saver.current().appearanceMode, "dark");
});

test("waiting for the queue also waits for a copy sent on leaving", async () => {
  const world = createWorld();
  const page = world.openPage();
  void page.saver.update({ appearanceMode: "light" });
  void page.saver.update({ appearanceMode: "dark" });
  await settle();
  page.hide();
  let idle = false;
  void page.saver.idle().then(() => { idle = true; });
  await world.sent[0].land();
  assert.equal(world.sent.length, 2);
  assert.equal(idle, false);
  await world.sent[1].fail();
  await world.sent[2].land();
  assert.equal(idle, true);
  assert.deepEqual(page.errors, []);
});

test("the next page keeps a choice the server does not have yet, and saves it again", async () => {
  const world = createWorld();
  const first = world.openPage();
  void first.saver.update({ appearanceMode: "dark" });
  await settle();
  await first.leave();
  const next = world.openPage();
  assert.equal(next.load(), true);
  assert.equal(next.shown(), "dark");
  await settle();
  assert.deepEqual(world.sent[1].body, { appearanceMode: "dark", accentColor: "green" });
  for (const request of world.sent) await request.land();
  assert.equal(world.server.settings.appearanceMode, "dark");
  assert.equal(next.shown(), "dark");
});

test("a confirmed choice leaves no saving mark", async () => {
  const world = createWorld();
  const page = world.openPage();
  void page.saver.update({ appearanceMode: "dark" });
  await settle();
  await world.sent[0].land();
  assert.equal(world.storage.getItem("nowment:theme"), '{"appearanceMode":"dark"}');
});

for (const [name, copyLandsFirst] of [["its read already matched", true], ["its own save was answered", false]] as const) {
  test(`an older save landing after the next page loaded is repaired within the minute, though ${name}`, async () => {
    const world = createWorld();
    const first = world.openPage();
    void first.saver.update({ appearanceMode: "light" });
    void first.saver.update({ appearanceMode: "dark" });
    await settle();
    await first.leave();
    if (copyLandsFirst) await world.sent[1].land();
    world.clock.now += 1000;
    const second = world.openPage();
    second.load();
    await settle();
    if (!copyLandsFirst) await world.sent[2].land();
    await world.sent[0].land();
    assert.equal(world.server.settings.appearanceMode, "light");
    await second.leave();
    world.clock.now += THEME_SAVE_WAIT_MS - 1001;
    const third = world.openPage();
    third.load();
    await settle();
    assert.equal(third.shown(), "dark");
    await world.sent.at(-1)!.land();
    assert.equal(world.server.settings.appearanceMode, "dark");
    await third.leave();
    world.clock.now += 1;
    world.server.settings = { ...stored, appearanceMode: "light" };
    const late = world.openPage();
    late.load();
    assert.equal(late.shown(), "light", "loading again does not extend the minute");
  });
}

test("an appearance picked after a stale read does not erase a birth date still being saved", async () => {
  const world = createWorld();
  const first = world.openPage();
  void first.saver.update({ birthDate: "1990-04-12" });
  await settle();
  await first.leave();
  const next = world.openPage();
  next.load();
  await world.sent[0].land();
  void next.saver.update({ appearanceMode: "dark" });
  await settle();
  await world.sent[1].land();
  assert.deepEqual(world.server.settings, { appearanceMode: "dark", accentColor: "green", birthDate: "1990-04-12" });
  assert.equal(next.saver.current().birthDate, "1990-04-12");
});

test("a copy that failed is sent again the next time the page is left", async () => {
  const world = createWorld();
  const page = world.openPage();
  void page.saver.update({ appearanceMode: "dark" });
  void page.saver.update({ birthDate: "1990-04-12" });
  await settle();
  page.hide();
  await world.sent[1].fail();
  await page.leave();
  assert.equal(world.sent.length, 3);
  await world.sent[2].land();
  assert.equal(world.server.settings.birthDate, "1990-04-12");
});

test("the next page repairs a choice an older save overwrote", async () => {
  const world = createWorld();
  const first = world.openPage();
  void first.saver.update({ appearanceMode: "light" });
  void first.saver.update({ appearanceMode: "dark" });
  await settle();
  await first.leave();
  await world.sent[1].land();
  await world.sent[0].land();
  assert.equal(world.server.settings.appearanceMode, "light");
  const next = world.openPage();
  next.load();
  await settle();
  await world.sent[2].land();
  assert.equal(world.server.settings.appearanceMode, "dark");
  assert.equal(next.shown(), "dark");
});

test("a birth date still being saved is not overwritten when the next page saves the appearance again", async () => {
  const world = createWorld();
  const first = world.openPage();
  void first.saver.update({ appearanceMode: "dark" });
  void first.saver.update({ birthDate: "1990-04-12" });
  await settle();
  await first.leave();
  const next = world.openPage();
  next.load();
  await settle();
  for (const request of world.sent) await request.land();
  assert.deepEqual(world.server.settings, { appearanceMode: "dark", accentColor: "green", birthDate: "1990-04-12" });
  assert.equal(next.saver.current().birthDate, "1990-04-12");
});

test("the server wins when the saving mark is settled, old, from the future, someone else's or unreadable", async () => {
  const kept = async (prepare: (world: ReturnType<typeof createWorld>) => Promise<void> | void, userId = "7") => {
    const world = createWorld();
    await prepare(world);
    world.server.settings = { ...stored, appearanceMode: "light" };
    const before = world.sent.length;
    const next = world.openPage(userId);
    next.load();
    await settle();
    assert.equal(next.shown(), "light");
    assert.equal(world.sent.length, before);
  };
  const leaveSaving = async (world: ReturnType<typeof createWorld>) => {
    const page = world.openPage();
    void page.saver.update({ appearanceMode: "dark" });
    await settle();
    await page.leave();
  };
  await kept(async (world) => {
    const page = world.openPage();
    const save = page.saver.update({ appearanceMode: "dark" });
    await settle();
    await world.sent[0].land();
    await save;
  });
  await kept(async (world) => { await leaveSaving(world); world.clock.now += THEME_SAVE_WAIT_MS; });
  await kept(async (world) => { await leaveSaving(world); world.clock.now -= 1; });
  await kept(leaveSaving, "8");
  await kept((world) => { world.device.set("nowment:theme", JSON.stringify({ appearanceMode: "sepia", saving: { userId: "7", at: world.clock.now } })); });
  await kept((world) => { world.device.set("nowment:theme", "null"); });
  await kept((world) => { world.device.set("nowment:theme", "{broken"); });
});

test("a birth date change alone leaves no saving mark for the appearance", async () => {
  const world = createWorld();
  const page = world.openPage();
  void page.saver.update({ birthDate: "1990-04-12" });
  await settle();
  assert.equal(world.storage.getItem("nowment:theme"), '{"appearanceMode":"system"}');
});

test("a refused save clears the saving mark and shows the stored choice", async () => {
  const world = createWorld();
  const page = world.openPage();
  void page.saver.update({ appearanceMode: "dark" });
  await settle();
  await world.sent[0].fail();
  assert.equal(page.shown(), "system");
  assert.deepEqual(page.errors, ["offline"]);
  assert.equal(world.storage.getItem("nowment:theme"), '{"appearanceMode":"system"}');
});

test("signing out takes the user id off the device and keeps the appearance", async () => {
  const world = createWorld();
  const page = world.openPage();
  void page.saver.update({ appearanceMode: "dark" });
  await settle();
  assert.match(world.storage.getItem("nowment:theme")!, /"userId":"7"/);
  forgetOfflineUser(world.storage);
  assert.equal(world.storage.getItem("nowment:theme"), '{"appearanceMode":"dark"}');
  for (const untouched of ["{broken", "null", '{"appearanceMode":"light"}']) {
    world.device.set("nowment:theme", untouched);
    forgetOfflineUser(world.storage);
    assert.equal(world.storage.getItem("nowment:theme"), untouched);
  }
  world.device.delete("nowment:theme");
  forgetOfflineUser(world.storage);
  assert.equal(world.storage.getItem("nowment:theme"), null);
});

test("the shell sends queued settings when the page is left and marks the appearance while it saves", () => {
  const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /useEffect\(\(\) => flushOnLeave\(window, document, settingsWriter\.flush\), \[settingsWriter\]\);/);
  assert.match(shell, /applySettings\(next, savingSince\)/);
  assert.match(shell, /JSON\.stringify\(appearanceOnly \? appearanceBody\(next\) : next\)/);
  assert.match(shell, /themeStillSaving\(localStorage, id\)/);
});
