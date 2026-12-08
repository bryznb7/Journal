import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import type { BackupDocument, Dashboard, ImportPreview, ImportResult, JournalEntry, JournalVersion, JournalVersionPreview, JournalVersionText, MemoryPage, OnThisDay, Reminder, RestoreCounts, SearchResult, Settings, Thought, ThoughtType, WishlistItem, WrittenDays, YearReview } from "../lib/types";
import type dashboard from "../../api/internal/httpapi/testdata/shapes/dashboard.json";
import type importPreview from "../../api/internal/httpapi/testdata/shapes/import-preview.json";
import type importResult from "../../api/internal/httpapi/testdata/shapes/import-result.json";
import type journalEntry from "../../api/internal/httpapi/testdata/shapes/journal-entry.json";
import type journalExport from "../../api/internal/httpapi/testdata/shapes/journal-export.json";
import type journalVersion from "../../api/internal/httpapi/testdata/shapes/journal-version.json";
import type journalVersionPreviews from "../../api/internal/httpapi/testdata/shapes/journal-version-previews.json";
import type journalVersions from "../../api/internal/httpapi/testdata/shapes/journal-versions.json";
import type memories from "../../api/internal/httpapi/testdata/shapes/memories.json";
import type onThisDay from "../../api/internal/httpapi/testdata/shapes/on-this-day.json";
import type reminder from "../../api/internal/httpapi/testdata/shapes/reminder.json";
import type restoreCounts from "../../api/internal/httpapi/testdata/shapes/restore-counts.json";
import type search from "../../api/internal/httpapi/testdata/shapes/search.json";
import type settings from "../../api/internal/httpapi/testdata/shapes/settings.json";
import type thought from "../../api/internal/httpapi/testdata/shapes/thought.json";
import type thoughtTypes from "../../api/internal/httpapi/testdata/shapes/thought-types.json";
import type wishlistItem from "../../api/internal/httpapi/testdata/shapes/wishlist-item.json";
import type writtenDays from "../../api/internal/httpapi/testdata/shapes/written-days.json";
import type yearReview from "../../api/internal/httpapi/testdata/shapes/year-review.json";

type Widen<T> = T extends string ? string : T extends number ? number : T extends boolean ? boolean
  : T extends readonly (infer Item)[] ? Widen<Item>[] : T extends object ? { [Key in keyof T]: Widen<T[Key]> } : T;

function fits<Type, Fixture extends Widen<Type>>(file: string): { file: string; fixture?: Fixture } {
  return { file };
}

const checked = [
  fits<Dashboard, typeof dashboard>("dashboard.json"),
  fits<ImportPreview, typeof importPreview>("import-preview.json"),
  fits<ImportResult, typeof importResult>("import-result.json"),
  fits<JournalEntry, typeof journalEntry>("journal-entry.json"),
  fits<BackupDocument, typeof journalExport>("journal-export.json"),
  fits<JournalVersion[], typeof journalVersions>("journal-versions.json"),
  fits<JournalVersionPreview[], typeof journalVersionPreviews>("journal-version-previews.json"),
  fits<JournalVersionText, typeof journalVersion>("journal-version.json"),
  fits<MemoryPage, typeof memories>("memories.json"),
  fits<OnThisDay, typeof onThisDay>("on-this-day.json"),
  fits<Reminder, typeof reminder>("reminder.json"),
  fits<RestoreCounts, typeof restoreCounts>("restore-counts.json"),
  fits<SearchResult, typeof search>("search.json"),
  fits<Settings, typeof settings>("settings.json"),
  fits<Thought, typeof thought>("thought.json"),
  fits<ThoughtType[], typeof thoughtTypes>("thought-types.json"),
  fits<WishlistItem, typeof wishlistItem>("wishlist-item.json"),
  fits<WrittenDays, typeof writtenDays>("written-days.json"),
  fits<YearReview, typeof yearReview>("year-review.json"),
];

test("every API response fixture is checked against a web type", () => {
  const fixtures = readdirSync(new URL("../../api/internal/httpapi/testdata/shapes/", import.meta.url));
  assert.deepEqual(fixtures.sort(), checked.map((entry) => entry.file).sort());
});
