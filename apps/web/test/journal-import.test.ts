import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { categoryFromHash, categoryHref } from "../features/settings/settings-model";
import { dayInZone } from "../lib/dates";
import {
  combineDays, conflictLine, foundText, importBatches, importBody, importQuestion, importResultText, leftOutLines, MAX_DAY_BYTES, planLines,
  progressText, readImportFiles, saveBodyBytes, sourceLines, stoppedText, storageText, sumPreviews, writtenDays, type ImportFile, type ImportItem
} from "../lib/journal-import";
import type { ImportPlan, ImportPreview, ImportResult } from "../lib/types";
import { zipBlob } from "./zip-fixture";

const today = "2026-12-07";
const fixture = (name: string) => readFileSync(new URL(`./fixtures/import/${name}`, import.meta.url));
const file = (path: string, data: string | Uint8Array): ImportFile => ({ path, blob: new Blob([typeof data === "string" ? data : data as Uint8Array<ArrayBuffer>]) });
const read = (files: ImportFile[]) => readImportFiles(files, { today, timeZone: "UTC" });
const result = (fields: Partial<ImportResult> = {}): ImportResult => ({ created: 0, merged: 0, replaced: 0, skipped: 0, identical: 0, tooLong: [], ...fields });
const plan = (fields: Partial<ImportPlan> = {}): ImportPlan => ({ ...result(fields), bytes: fields.bytes ?? 0 });

const dayOneDays = [
  {
    date: "2023-12-31",
    content: "Breakfast with Sam. Backed up C:\\Users\\sam first.\n\nNew Year's Eve, late. Watched the fireworks from the roof!\n\n1. Call home\n2. Sleep - finally\n\n#Family"
  },
  { date: "2024-01-01", content: "Morning walk along the river. Cold!\n\n#walks" },
  { date: "2024-01-03", content: "Back at work in Tokyo. The first train was quiet." }
];

test("a day is the instant's date in the entry's zone, across midnight", () => {
  assert.equal(dayInZone(Date.parse("2024-01-01T04:30:00Z"), "America/New_York"), "2023-12-31");
  assert.equal(dayInZone(Date.parse("2024-01-01T05:00:00Z"), "America/New_York"), "2024-01-01");
  assert.equal(dayInZone(Date.parse("2023-12-31T16:00:00Z"), "Asia/Singapore"), "2024-01-01");
  assert.equal(dayInZone(Date.parse("2024-01-01T04:30:00Z"), "UTC"), "2024-01-01");
  assert.equal(dayInZone(Date.parse("2024-01-01T12:00:00Z"), "Not/AZone"), dayInZone(Date.parse("2024-01-01T12:00:00Z")));
  assert.equal(dayInZone(Number.NaN, "UTC"), null);
  assert.equal(dayInZone(9e15, "UTC"), null);
});

test("a Day One export joins a day's entries in creation order, cleans the text and keeps fitting tags", async () => {
  const reading = await read([file("Journal.json", fixture("day-one-journal.json"))]);
  assert.deepEqual(reading.days, dayOneDays);
  assert.equal(reading.media, 2);
  assert.deepEqual(reading.droppedTags, ["Work Life", "2024"]);
  assert.deepEqual(reading.notImported, [{ name: "Journal.json", reason: "Entry 5: no valid date" }]);
  assert.deepEqual(reading.sources.dayOne, { files: 1, entries: 6 });
  assert.ok(!JSON.stringify(reading.days).includes("Rich text only"), "richText is not read");
  assert.ok(!JSON.stringify(reading.days).includes("dayone-moment"), "media references are removed");

  const zipped = await read([file("Day One export.zip", new Uint8Array(await zipBlob([
    { name: "Journal.json", data: new Uint8Array(fixture("day-one-journal.json")) },
    { name: "photos/0cc175b9c0f1b6a831c399e269772661.jpeg", data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }
  ]).arrayBuffer()))]);
  assert.deepEqual(zipped.days, dayOneDays);
  assert.equal(zipped.otherFiles, 1);
  assert.deepEqual(sourceLines(zipped.sources), ["Day One: 1 file, 6 entries"]);
  assert.ok(leftOutLines(zipped, today).includes("Photos and other media in 2 entries were left out; only the text is imported."));
  assert.ok(leftOutLines(zipped, today).includes("1 other file, such as a photo, was not read."));
  assert.ok(leftOutLines(zipped, today).includes("Tags Dearo cannot keep: Work Life, 2024."));
});

test("a Journey export zip turns HTML into Markdown in each entry's zone", async () => {
  const reading = await read([file("journey-export.zip", new Uint8Array(await zipBlob([
    { name: "1704038400000-a1b2c3.json", data: new Uint8Array(fixture("journey-1704038400000-a1b2c3.json")) },
    { name: "1704038400000-a1b2c3-photo.jpg", data: new Uint8Array([0xff, 0xd8]) },
    { name: "1704171600000-d4e5f6.json", data: new Uint8Array(fixture("journey-1704171600000-d4e5f6.json")) }
  ]).arrayBuffer()))]);
  assert.deepEqual(reading.days, [
    {
      date: "2024-01-01",
      content: [
        "First day at the **new** studio.", "Notes:\nbring *keys* & badge", "- Paint\n- Brushes\n  - Round", "1. Sketch\n2. Ink", "## Later",
        "See [the studio site](https://example.com/studio) and this.", "<3 'quoted' \u263a", "#studio"
      ].join("\n\n")
    },
    { date: "2024-01-02", content: "Quiet day.\nRead by the window." }
  ]);
  assert.ok(!reading.days[0].content.includes("alert"));
  assert.ok(!reading.days[0].content.includes("javascript"));
  assert.equal(reading.media, 1);
  assert.equal(reading.otherFiles, 1);
  assert.deepEqual(reading.droppedTags, ["Big Plans"]);
  assert.deepEqual(sourceLines(reading.sources), ["Journey: 2 files"]);

  const array = await read([file("entries.json", JSON.stringify([
    { date_journal: Date.parse("2024-03-01T12:00:00Z"), text: "One", timezone: "UTC" },
    { date_journal: Date.parse("2024-03-02T12:00:00Z"), text: "Two", timeZone: "UTC" }
  ]))]);
  assert.deepEqual(array.days.map((day) => day.date), ["2024-03-01", "2024-03-02"]);
  assert.deepEqual(sourceLines(array.sources), ["Journey: 1 file, 2 entries"]);
});

test("a Markdown folder reads front matter and file-name dates and skips hidden folders", async () => {
  const utf16 = new Uint8Array([0xff, 0xfe, ...Array.from("Written in UTF-16.", (c) => [c.charCodeAt(0), 0]).flat()]);
  const reading = await read([
    file("Journal/2024-01-05.md", "# Friday\r\n\r\nWrote this in Obsidian.\r\n"),
    file("Journal/notes/morning.md", "---\ntitle: Morning\ndate: \"2024-01-06T07:30:00+08:00\"\ntags: [run]\n---\nSunrise run.\n"),
    file("Journal/2024-01-07 weekly.markdown", "---\ndate: '2024-01-08'\n---\n\nFront matter wins.\n"),
    file("Journal/2024/01/09.txt", "Plain text day.\r\n"),
    file("Journal/.obsidian/workspace.json", "{\"main\":{}}"),
    file("Journal/.trash/2024-01-10.md", "Deleted note."),
    file("Journal/attachments/photo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
    file("Journal/ideas.md", "No date here."),
    file("Journal/2024-01-11.md", utf16),
    file("Journal/2024-01-12.md", new Uint8Array([0x48, 0xc3, 0x28])),
    file("Journal/2024-13-40 then 2024-01-13.md", "Second date in the name."),
    file("Journal/2024-01-14.md", "Has a\u0000NUL"),
    file("Journal/2999-01-01.md", "From the future."),
    file("Journal/2024-01-15.md", "---\ndate: not a date\n---\nFalls back to the name.")
  ]);
  assert.deepEqual(reading.days, [
    { date: "2024-01-05", content: "# Friday\n\nWrote this in Obsidian." },
    { date: "2024-01-06", content: "Sunrise run." },
    { date: "2024-01-08", content: "Front matter wins." },
    { date: "2024-01-09", content: "Plain text day." },
    { date: "2024-01-11", content: "Written in UTF-16." },
    { date: "2024-01-13", content: "Second date in the name." },
    { date: "2024-01-15", content: "Falls back to the name." }
  ]);
  assert.deepEqual(reading.notImported, [
    { name: "Journal/2024-01-12.md", reason: "Not a text file" },
    { name: "Journal/2024-01-14.md", reason: "Not a text file" },
    { name: "Journal/ideas.md", reason: "No date in the file name or front matter" }
  ]);
  assert.equal(reading.otherFiles, 1);
  assert.equal(reading.future, 1);
  assert.deepEqual(sourceLines(reading.sources), ["Markdown or text: 8 files"]);
  assert.deepEqual(leftOutLines(reading, today), [
    "1 other file, such as a photo, was not read.",
    "1 day dated in the future was left out.",
    "Journal/2024-01-12.md: Not a text file.",
    "Journal/2024-01-14.md: Not a text file.",
    "Journal/ideas.md: No date in the file name or front matter."
  ]);
});

test("a Dearo backup adds its journal days and counts what it leaves out", async () => {
  const reading = await read([file("dearo-2026-12-01.json", JSON.stringify({
    schemaVersion: 4, exportedAt: "2026-12-01T10:00:00.000Z", settings: { appearanceMode: "system", accentColor: "green", birthDate: null },
    dailyEntries: [{ date: "2026-11-30", content: "Backup day.\n" }, { date: "2026-11-31", content: "bad" }, { date: "2026-12-01", content: "   " }],
    thoughtTypes: [{ id: 1, name: "Idea" }], thoughts: [{ id: 1 }, { id: 2 }], wishlistItems: [{ id: 1 }]
  })), file("other.json", "{\"hello\":1}"), file("broken.json", "{")]);
  assert.deepEqual(reading.days, [{ date: "2026-11-30", content: "Backup day." }]);
  assert.equal(reading.backupOther, 3);
  assert.deepEqual(sourceLines(reading.sources), ["Dearo backup: 1 file, 3 days"]);
  assert.deepEqual(reading.notImported, [
    { name: "broken.json", reason: "Not valid JSON" },
    { name: "dearo-2026-12-01.json", reason: "Day 2: not a valid day" },
    { name: "other.json", reason: "Not a Day One, Journey or Dearo file" }
  ]);
  assert.ok(leftOutLines(reading, today).includes("Only journal days are imported from a Dearo backup; 3 thoughts and wishlist items were left out."));
});

test("days combine timed entries first, drop NUL, future and too-long days, and never repeat a tag", () => {
  const item = (fields: Partial<ImportItem>): ImportItem => ({ date: "2024-05-01", text: "", tags: [], at: null, path: "a", ...fields });
  const nul = String.fromCharCode(0);
  const combined = combineDays([
    item({ text: "From a note.", path: "b.md" }),
    item({ text: "Late entry.", at: 2000, tags: ["travel", "Work"] }),
    item({ text: "Early #work entry.", at: 1000, tags: ["Travel"] }),
    item({ text: "Another note.", path: "a.md" }),
    item({ date: "2024-05-02", text: `Clean${nul} text` }),
    item({ date: "2024-05-03", text: " \n\t " }),
    item({ date: "2026-12-08", text: "Tomorrow, written in a zone ahead." }),
    item({ date: "2026-12-09", text: "Two days on." }),
    item({ date: "2024-05-04", text: "x".repeat(MAX_DAY_BYTES - 2) }),
    item({ date: "2024-05-05", text: "x".repeat(MAX_DAY_BYTES - 1) })
  ], today);
  assert.deepEqual(combined.days, [
    { date: "2024-05-01", content: "Early #work entry.\n\nLate entry.\n\nAnother note.\n\nFrom a note.\n\n#Travel" },
    { date: "2024-05-02", content: "Clean text" },
    { date: "2024-05-04", content: "x".repeat(MAX_DAY_BYTES - 2) },
    { date: "2026-12-08", content: "Tomorrow, written in a zone ahead." }
  ]);
  assert.equal(combined.future, 1);
  assert.deepEqual(combined.tooLong, ["2024-05-05"]);
  assert.equal(MAX_DAY_BYTES, 2 * 1024 * 1024 - 1024);
});

test("the save body size is the UTF-8 size of JSON.stringify", () => {
  for (const text of ["", "plain", "say \"hi\"", "back\\slash", "line\nbreak\r\ttab", "\b\f", "\u0001\u001f", "<&>", "\u65e5\u8a18", "\u{1F600}", "\u2028\u2029", "\ud800", "lone \udfff end"]) {
    assert.equal(saveBodyBytes(text), Buffer.byteLength(JSON.stringify(text)), JSON.stringify(text));
  }
  assert.equal(saveBodyBytes("\ud800"), 8);
  assert.equal(saveBodyBytes("\u2028"), 5);
});

test("batches hold at most 5000 days and the byte limit, counted from the exact body, oldest first", () => {
  const days = Array.from({ length: 12_001 }, (_, index) => ({ date: new Date(Date.UTC(1990, 0, 1 + index)).toISOString().slice(0, 10), content: `Day ${index} \u00e9 "q"` }));
  const batches = importBatches(days);
  assert.deepEqual(batches.map((batch) => batch.length), [5000, 5000, 2001]);
  assert.deepEqual(batches.flat(), days);

  const small = importBatches(days.slice(0, 50), 5000, 400);
  for (const [index, batch] of small.entries()) {
    const size = Buffer.byteLength(importBody(batch, "replace", false));
    assert.ok(size <= 400, `batch ${index} is ${size} bytes`);
    const next = small[index + 1]?.[0];
    if (next) assert.ok(Buffer.byteLength(importBody([...batch, next], "replace", false)) > 400, `batch ${index} could hold one more day`);
  }
  assert.deepEqual(small.flat(), days.slice(0, 50));
  assert.equal(importBody([{ date: "2024-01-01", content: "a" }], "skip", true), "{\"entries\":[{\"date\":\"2024-01-01\",\"content\":\"a\"}],\"policy\":\"skip\",\"dryRun\":true}");
});

test("previews of several batches add up, and the plan, question and result follow the counts", () => {
  const preview = (fields: Partial<ImportPreview>): ImportPreview => ({ skip: plan(), merge: plan(), replace: plan(), conflicts: [], used: 0, cap: 0, ...fields });
  const sum = sumPreviews([
    preview({ skip: plan({ created: 300, skipped: 5, bytes: 1000 }), replace: plan({ created: 300, replaced: 5, bytes: 4000 }), conflicts: [{ date: "2024-01-05", existingWords: 120, importedWords: 1 }], used: 10, cap: 100 }),
    preview({ skip: plan({ created: 12, skipped: 4, identical: 4, bytes: 500 }), replace: plan({ created: 12, replaced: 4, identical: 4, bytes: 2000, tooLong: [] }), conflicts: [{ date: "2025-02-01", existingWords: 1, importedWords: 80 }], used: 10, cap: 100 })
  ]);
  assert.deepEqual(sum.skip, plan({ created: 312, skipped: 9, identical: 4, bytes: 1500 }));
  assert.deepEqual(sum.replace, plan({ created: 312, replaced: 9, identical: 4, bytes: 6000 }));
  assert.deepEqual(sum.conflicts.map((conflict) => conflict.date), ["2024-01-05", "2025-02-01"]);
  assert.equal(writtenDays(sum.replace), 321);
  assert.equal(conflictLine(sum.conflicts[0], today), "5 Jan 2024: yours 120 words, imported 1 word");

  assert.deepEqual(planLines(sum, "skip"), ["312 new days to add.", "4 days are already the same in Dearo.", "2 days you have already written have different text.", "9 days keep only your text."]);
  assert.deepEqual(planLines(sum, "replace").slice(-1), ["9 days get the imported text in place of yours, and yours stays in version history."]);
  assert.deepEqual(planLines({ ...sum, conflicts: sum.conflicts.slice(1), merge: plan({ merged: 1, tooLong: ["2024-01-05"] }) }, "merge"), [
    "1 day you have already written has different text.", "1 day gets the imported text below yours.",
    "1 day is left as written, because both texts together would be too long for one day."
  ]);

  assert.equal(importQuestion(sum.replace), "Import 312 new days and replace 9 days you have already written? The text you replace stays in each day's version history.");
  assert.equal(importQuestion(sum.skip), "Import 312 new days? 9 days you have already written stay as they are.");
  assert.equal(importQuestion(plan({ created: 1, skipped: 1 })), "Import 1 new day? 1 day you have already written stays as it is.");
  assert.equal(importQuestion(plan({ merged: 2 })), "Add the imported text below 2 days you have already written? What you wrote stays first, and each day's earlier text stays in its version history.");

  assert.equal(importResultText(result({ created: 312, replaced: 9, identical: 4 })), "Imported 312 new days and replaced 9 days. 4 days were already in Dearo.");
  assert.equal(importResultText(result({ created: 1, merged: 1, replaced: 1, identical: 1 })), "Imported 1 new day, replaced 1 day and added to 1 day. 1 day was already in Dearo.");
  assert.equal(importResultText(result({ identical: 2, skipped: 1 })), "Nothing new to import. 2 days were already in Dearo. 1 day you had already written was left as written.");
  assert.equal(importResultText(result({ merged: 2, tooLong: ["2024-01-05"] })), "Added to 2 days. 1 day was left as written, because both texts together would be too long.");
});

test("Settings opens the Import pane at #import, after Backup and restore", () => {
  const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.equal(categoryFromHash("settings", "#import"), "import");
  assert.equal(categoryHref("import"), "/settings#import");
  const frame = source("features/settings/settings-frame.tsx");
  assert.ok(frame.indexOf('{ key: "import", label: "Import" }') > frame.indexOf('{ key: "backup", label: "Backup and restore" }'));
  assert.match(source("features/settings/settings-page.tsx"), /\{open === "import" && <ImportPane restoring=\{restoring\} \/>\}/);
  const pane = source("features/settings/import-pane.tsx");
  assert.equal(pane.match(/className="primary"/g)?.length, 1, "one ink primary");
  assert.match(pane, /<ConfirmDialog[^>]*?tone="neutral"/);
  assert.match(pane, /setAttribute\("webkitdirectory", ""\)/);
  assert.match(pane, /useClientValue\(\(\) => "webkitdirectory" in document\.createElement\("input"\), false\)/);
  assert.match(pane, /<fieldset[\s\S]*?<legend/);
  assert.match(pane, /ref=\{progress\} tabIndex=\{-1\} role="status"/);
  assert.match(pane, /ref=\{stopped\} tabIndex=\{-1\} role="alert"[\s\S]*?Continue import/);
  assert.match(pane, /ref=\{finished\} tabIndex=\{-1\}/);
  assert.match(pane, /setStatus\(importResultText\(result\), "success"\)/);
  for (const path of ["features/settings/import-pane.tsx", "lib/journal-import.ts", "lib/html-to-markdown.ts", "lib/zip.ts"]) {
    assert.doesNotMatch(source(path), /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|DOMParser|createContextualFragment/, path);
  }
});

test("storage, progress and stop messages name sizes and parts", () => {
  const preview: ImportPreview = { skip: plan({ bytes: 1000 }), merge: plan({ bytes: -5 }), replace: plan({ bytes: Math.round(12.25 * 1048576) }), conflicts: [], used: Math.round(35.9 * 1048576), cap: 40 * 1048576 };
  assert.equal(storageText(preview, "skip"), null);
  assert.equal(storageText(preview, "merge"), null);
  assert.equal(storageText(preview, "replace"), "This import needs about 12.3 MiB more and your Dearo has 4.1 MiB free.");
  const days = [{ date: "2024-01-01", content: "a" }];
  assert.equal(progressText(0, [days]), "Importing 1 day…");
  assert.equal(progressText(1, [days, days, days]), "Importing part 2 of 3…");
  assert.equal(stoppedText(0, 1), "The import stopped.");
  assert.equal(stoppedText(2, 3), "Imported 2 of 3 parts.");
  assert.equal(foundText({ days: [] } as never), "No dated writing was found to import.");
  assert.equal(foundText({ days } as never), "Found 1 day to import.");
});
