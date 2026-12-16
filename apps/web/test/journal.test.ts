import assert from "node:assert/strict";
import test from "node:test";
import { calendarMonthDays, dailyPrompt, isValidDate } from "../lib/dates";
import { applyJournalOnboardingStatus, countWords, putJournalEntry, resumeJournalDraft } from "../features/journal/journal-page";
import { createAutosaver } from "../lib/autosave";
import type { JournalEntry } from "../lib/types";
import { existsSync, readFileSync } from "node:fs";
import { dayOfYear, daySummary, daysInYear, dayShortcut, isoWeek, mondayFirst, monthSentence, shiftDate, shiftMonth } from "../features/journal/leaf-date";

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
  for (const s of ['aria-labelledby="version-history-title"', "loadVersionPreviews(api, date, controller.signal)", "loadVersion(api, date, openId, controller.signal)", "No earlier versions yet.", "Restore is available once this day's text is saved.", "Unable to load this version.", "Loading this version…"]) assert.ok(dialog.includes(s), s);
  assert.ok(!dialog.includes("/api/journal/versions/"), "the dialog reads versions through lib/versions.ts");
  assert.ok(readFileSync(new URL("../components/draft-conflict.tsx", import.meta.url), "utf8").includes("The saved version will stay in Version history."));
});

test("AC-30 onboarding card copy", () => {
  const source = readFileSync(new URL("../features/journal/day-editor.tsx", import.meta.url), "utf8");
  for (const s of ['<h2 id="journal-onboarding-heading">Welcome</h2>', "Your journal is private to your account. It saves as you type.", "journal-onboarding-dismissed", 'sessionStorage.setItem(onboardingKey, "1"); setShowOnboarding(false);']) assert.ok(source.includes(s), s);
});

test("the leaf corner counts the ISO week and the day of the shown date", () => {
  assert.equal(isoWeek("2026-12-02"), 49);
  assert.equal(isoWeek("2026-11-30"), 49);
  assert.equal(isoWeek("2027-01-01"), 53);
  assert.equal(isoWeek("2024-12-30"), 1);
  assert.equal(dayOfYear("2026-12-02"), 336);
  assert.equal(dayOfYear("2024-12-31"), 366);
  assert.equal(daysInYear(2026), 365);
  assert.equal(daysInYear(2024), 366);
  assert.equal(daysInYear(1900), 365);
  assert.equal(daysInYear(2000), 366);
});

test("day and month steps cross month and year edges", () => {
  assert.equal(shiftDate("2026-12-01", -1), "2026-11-30");
  assert.equal(shiftDate("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDate("2024-02-28", 1), "2024-02-29");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(mondayFirst(0), 6);
  assert.equal(mondayFirst(1), 0);
});

test("the month total and the phone summary row read calmly", () => {
  assert.equal(monthSentence(21, "November", false), "You wrote on 21 days in November");
  assert.equal(monthSentence(1, "December", true), "You wrote on 1 day in December");
  assert.equal(monthSentence(0, "December", true), "Nothing written in December yet");
  assert.equal(monthSentence(0, "June", false), "Nothing written in June");
  assert.equal(daySummary({ thoughts: 1, tags: 3, versions: 3 }), "1 thought · 3 tags · 3 versions");
  assert.equal(daySummary({ thoughts: 0, tags: 1, versions: 0 }), "No thoughts · 1 tag · No versions");
  assert.equal(daySummary({ thoughts: null, tags: 0, versions: null }), "No tags");
});

test("Alt+Left, Alt+Right and Alt+T step through days and nothing else does", () => {
  const key = (over: Partial<Parameters<typeof dayShortcut>[0]>) => dayShortcut({ altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, key: "", code: "", ...over });
  assert.equal(key({ key: "ArrowLeft" }), "previous");
  assert.equal(key({ key: "ArrowRight" }), "next");
  assert.equal(key({ key: "†", code: "KeyT" }), "today");
  assert.equal(key({ key: "ArrowLeft", altKey: false }), null);
  assert.equal(key({ key: "ArrowLeft", ctrlKey: true }), null);
  assert.equal(key({ key: "ArrowRight", shiftKey: true }), null);
  assert.equal(key({ key: "x", code: "KeyX" }), null);
});

test("the journal page keeps its day navigation, calendar and margin contracts", () => {
  const read = (name: string) => readFileSync(new URL(`../features/journal/${name}`, import.meta.url), "utf8");
  const page = read("journal-page.tsx");
  for (const s of ['aria-label="Days"', 'aria-keyshortcuts="Alt+ArrowLeft"', 'aria-keyshortcuts="Alt+ArrowRight"', 'aria-keyshortcuts="Alt+T"', 'title="Previous day (Alt+Left arrow)"', 'title="Next day (Alt+Right arrow)"', 'aria-current="date"', "Back to today", "Choose a date", "Month", "/api/journal/month/${month}", "Unable to load this day's thoughts."]) assert.ok(page.includes(s), s);
  assert.match(page, /const canNext = !!today && date < today;/);
  assert.match(page, /if \(target > today\) return;/);
  const margin = read("journal-margin.tsx");
  for (const s of ["aria-label={`Journal dates for ${month}`}", 'aria-label="Previous month"', 'aria-label="Next month"', "Retry thoughts", "New thought", "Version history", "Preview", 'className="chip-button"', "aria-label={`Search for #${tag}`}", 'aria-label="Month and this day"', "This day"]) assert.ok(margin.includes(s), s);
  const editor = read("day-editor.tsx");
  for (const s of ['className={`leaf leaf-perforated', "<PageHeading key={date}", "Another question", "History", 'aria-haspopup="dialog"', "Version restored", "Undo", "Not started", "Retry save", "Open full page", "What’s on your mind today?"]) assert.ok(editor.includes(s), s);
  const css = read("day-editor.module.css");
  assert.match(css, /field-sizing: content/);
  assert.match(css, /@supports not \(field-sizing: content\)/);
  assert.match(css, /\.writing\[hidden\] \{\s*display: none;/);
  assert.match(css, /scroll-padding-bottom/);
  assert.match(css, /\.foot \{[^}]*position: sticky;[^}]*bottom: 0;/);
  assert.match(css, /bottom: calc\(61px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /min-height: 14rem;\s*background-image: repeating-linear-gradient\(to bottom, transparent 0 calc\(1\.875rem - 1px\), var\(--hairline\) calc\(1\.875rem - 1px\) 1\.875rem\);\s*line-height: 1\.875rem;/);
});

test("restore previews in the dialog, keeps the confirm and offers Undo with the replaced text", () => {
  const editor = readFileSync(new URL("../features/journal/day-editor.tsx", import.meta.url), "utf8");
  const restore = editor.slice(editor.indexOf("onRestore={async (text) => {"));
  assert.ok(restore.indexOf("const before = content;") < restore.indexOf("await restoreText(text);"));
  assert.match(restore, /setUndo\(\{ date, text: before \}\)/);
  assert.match(editor, /const text = undo\.text;\s*setUndo\(null\);\s*await restoreText\(text\);/);
  const dialog = readFileSync(new URL("../features/journal/version-history-dialog.tsx", import.meta.url), "utf8");
  assert.match(dialog, /<ConfirmDialog title="Go back to this version\?"[^>]*confirmLabel="Restore"/);
  assert.match(dialog, /data-version-id=\{version\.id\}/);
  assert.match(dialog, /disabled=\{!canRestore \|\| shown === null\} onClick=\{\(\) => setRestoring\(shown\)\}/);
});
