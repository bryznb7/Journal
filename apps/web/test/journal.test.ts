import assert from "node:assert/strict";
import test from "node:test";
import { calendarMonthDays, dailyPrompt, isValidDate } from "../lib/dates";
import { applyJournalOnboardingStatus, countWords, journalContentAfterGet, putJournalEntry, resumeJournalDraft } from "../features/journal/journal-page";
import { createAutosaver } from "../lib/autosave";
import type { JournalEntry } from "../lib/types";
import { existsSync, readFileSync } from "node:fs";

type PutBody = { content: string; base: string; snapshot: boolean };
const entry = (updatedAt: string): JournalEntry => ({ date: "2026-11-07", content: "text", createdAt: null, updatedAt });

test("putJournalEntry sends base and snapshot and clears the flag only after a save that carried it", async () => {
  const bodies: PutBody[] = [];
  const base = { current: "2026-11-07T09:00:00.000Z" };
  const flag = { current: true };
  await putJournalEntry(async (body) => { bodies.push(body); return entry("2026-11-07T10:00:00.000Z"); }, "text", base, flag);
  assert.deepEqual(bodies, [{ content: "text", base: "2026-11-07T09:00:00.000Z", snapshot: true }]);
  assert.equal(base.current, "2026-11-07T10:00:00.000Z");
  assert.equal(flag.current, false);

  const failedBase = { current: "2026-11-07T09:00:00.000Z" };
  const failedFlag = { current: true };
  await assert.rejects(putJournalEntry(async () => { throw Object.assign(new Error("x"), { status: 500 }); }, "text", failedBase, failedFlag));
  assert.equal(failedFlag.current, true);
  assert.equal(failedBase.current, "2026-11-07T09:00:00.000Z");

  const held = { current: false };
  let release!: (value: JournalEntry) => void;
  const sent: PutBody[] = [];
  const pending = putJournalEntry((body) => { sent.push(body); return new Promise((resolve) => { release = resolve; }); }, "text", { current: "" }, held);
  assert.equal(sent[0].snapshot, false);
  held.current = true;
  release(entry("2026-11-07T10:00:00.000Z"));
  await pending;
  assert.equal(held.current, true);
});

test("a save that finishes after the day changed leaves base alone", async () => {
  const base = { current: "B-stamp" };
  let current = true;
  await putJournalEntry(async () => { current = false; return entry("A-stamp"); }, "text", base, { current: false }, () => current);
  assert.equal(base.current, "B-stamp");
});

test("countWords ignores surrounding whitespace", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords(" \n "), 0);
  assert.equal(countWords(" a b\nc "), 3);
});

test("a resumed draft forces a snapshot and a date change clears the flag", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); }
  };
  const draftKey = "daybook:user_alice:journal:2026-11-07";
  const timers = { setTimer: () => 0, clearTimer() {} };
  const flag1 = { current: false };
  const saver1 = createAutosaver({
    draftKey, storage, onStatus: () => {}, ...timers,
    save: async (value) => { await putJournalEntry(async () => { throw Object.assign(new Error("x"), { status: 500 }); }, value, { current: "" }, flag1); }
  });
  flag1.current = true;
  saver1.input("restored");
  await saver1.flush();
  assert.equal(flag1.current, true);
  assert.equal(values.get(draftKey), "restored");
  saver1.cancel();

  const flag2 = { current: false };
  const bodies: PutBody[] = [];
  const saver2 = createAutosaver({
    draftKey, storage, onStatus: () => {}, ...timers,
    save: async (value) => { await putJournalEntry(async (body) => { bodies.push(body); return entry("2026-11-07T10:00:00.000Z"); }, value, { current: "" }, flag2); }
  });
  assert.equal(saver2.restore(), "restored");
  await resumeJournalDraft(flag2, saver2);
  assert.deepEqual(bodies, [{ content: "restored", base: "", snapshot: true }]);

  const source = readFileSync(new URL("../features/journal/day-editor.tsx", import.meta.url), "utf8");
  const get = source.indexOf("api<JournalEntry>(`/api/journal/${date}`, { signal");
  const effect = source.lastIndexOf("useEffect(", get);
  const reset = source.indexOf("forceSnapshot.current = false;", effect);
  assert.ok(get > 0 && effect >= 0 && reset > effect && reset < get, "the GET effect resets forceSnapshot before loading the entry");
  const reset2 = { current: false };
  const after: PutBody[] = [];
  await putJournalEntry(async (body) => { after.push(body); return entry(""); }, "next day", { current: "" }, reset2);
  assert.equal(after[0].snapshot, false);
});

test("calendar rejects impossible months", () => {
  for (const month of ["2026-00", "2026-13", "2026-9", "2026-09-01", "garbage"]) {
    assert.throws(() => calendarMonthDays(month), /Invalid calendar month/);
  }
});

test("calendar returns dates and weekdays, including leap February", () => {
  const days = calendarMonthDays("2024-02");
  assert.equal(days.length, 29);
  assert.deepEqual(days[0], { date: "2024-02-01", day: 1, weekday: 4 });
  assert.deepEqual(days[28], { date: "2024-02-29", day: 29, weekday: 4 });
});

test("date validation requires an exact real YYYY-MM-DD day", () => {
  assert.equal(isValidDate("2024-02-29"), true);
  for (const date of ["2026-02-29", "2026-04-31", "2026-00-01", "2026-1-01", "2026-09-07x"]) {
    assert.equal(isValidDate(date), false);
  }
});

test("daily prompt follows the legacy date rotation", () => {
  assert.equal(dailyPrompt("2026-09-07"), "What are you carrying with you today?");
  assert.equal(dailyPrompt("2026-09-07", 0), "What are you carrying with you today?");
  const shuffled = Array.from({ length: 13 }, (_, i) => dailyPrompt("2026-09-07", i + 1));
  assert.equal(new Set(shuffled).size, 13);
  assert.ok(!shuffled.includes(dailyPrompt("2026-09-07", 0)));
  assert.equal(dailyPrompt("2026-09-07", 14), dailyPrompt("2026-09-07", 0));
});

test("a stale entry GET cannot replace text after an overlapping PUT succeeds", () => {
  const date = "2026-09-07";
  let content = journalContentAfterGet("", date, "", "old", null);
  assert.equal(content, "old");
  content = "new";
  const staleGet = "old";
  content = journalContentAfterGet(date, date, content, staleGet, null);
  assert.equal(content, "new");
});

test("a late false status cannot reopen onboarding after a successful save", async () => {
  const draftKey = "daybook:user_alice:journal:2026-09-07";
  let resolveStatus!: (value: { hasEntries: boolean }) => void;
  const status = new Promise<{ hasEntries: boolean }>((resolve) => { resolveStatus = resolve; });
  let visible = false;
  const savedKeys = new Set<string>();
  const values = new Map<string, string>();
  const saver = createAutosaver({
    draftKey,
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); }
    },
    onStatus: () => {},
    save: async () => { savedKeys.add(draftKey); visible = false; }
  });
  const pending = applyJournalOnboardingStatus(status, () => true, () => !savedKeys.has(draftKey), (value) => { visible = value; });
  saver.input("written");
  await saver.flush();
  resolveStatus({ hasEntries: false });
  await pending;
  assert.equal(visible, false);
});

test("current journal status shows an empty journal and hides one with entries", async () => {
  let visible = false;
  const apply = (hasEntries: boolean) => applyJournalOnboardingStatus(
    Promise.resolve({ hasEntries }), () => true, () => true, (value) => { visible = value; }
  );
  await apply(false);
  assert.equal(visible, true);
  await apply(true);
  assert.equal(visible, false);
});

test("Home and the journal share one day editor that offers another question, keeps its draft key and today gate", () => {
  const read = (name: string) => readFileSync(new URL(`../features/${name}`, import.meta.url), "utf8");
  assert.ok(read("dashboard/dashboard-page.tsx").includes("<DayEditor"));
  assert.ok(read("journal/journal-page.tsx").includes("<DayEditor"));
  const journal = read("journal/day-editor.tsx");
  for (const s of ["Another question", "`daybook:${userId}:journal:${date}`", "isToday &&"]) assert.ok(journal.includes(s), s);
});

test("the version history dialog and the conflict notice carry the version history copy", () => {
  const dialogPath = new URL("../features/journal/version-history-dialog.tsx", import.meta.url);
  assert.ok(existsSync(dialogPath), "version-history-dialog.tsx exists");
  const dialog = readFileSync(dialogPath, "utf8");
  for (const s of ['aria-labelledby="version-history-title"', "/api/journal/versions/", "No earlier versions yet.", "Restore is available once this day's text is saved."]) assert.ok(dialog.includes(s), s);
  assert.ok(readFileSync(new URL("../components/draft-conflict.tsx", import.meta.url), "utf8").includes("The saved version will stay in Version history."));
});

test("AC-30 onboarding card copy", () => {
  const source = readFileSync(new URL("../features/journal/day-editor.tsx", import.meta.url), "utf8");
  for (const s of ["Welcome to Dearo", "Your journal is private to your account. It saves as you type.", "journal-onboarding-dismissed", 'sessionStorage.setItem(onboardingKey, "1"); setShowOnboarding(false);']) assert.ok(source.includes(s), s);
});
