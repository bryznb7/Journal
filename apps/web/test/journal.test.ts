import assert from "node:assert/strict";
import test from "node:test";
import { calendarMonthDays, dailyPrompt, isValidDate } from "../lib/dates";
import { applyJournalOnboardingStatus, journalContentAfterGet } from "../features/journal/journal-page";
import { createAutosaver } from "../lib/autosave";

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
