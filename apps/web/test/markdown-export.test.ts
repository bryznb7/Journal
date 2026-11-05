import assert from "node:assert/strict";
import test from "node:test";
import { entryYears, toMarkdown } from "../lib/markdown-export";

const doc = {
  schemaVersion: 4,
  dailyEntries: [
    { date: "2025-01-02", content: "B" },
    { date: "2024-12-31", content: "A" },
    { date: "2025-03-01", content: "  \n" },
  ],
};

test("toMarkdown sorts ascending, skips blank entries and ends with one newline", () => {
  assert.equal(toMarkdown(doc, null), "# Daybook journal\n\n## Tuesday, 31 December 2024\n\nA\n\n## Thursday, 2 January 2025\n\nB\n");
});

test("toMarkdown filters by year", () => {
  assert.equal(toMarkdown(doc, "2025"), "# Daybook journal – 2025\n\n## Thursday, 2 January 2025\n\nB\n");
});

test("entryYears lists non-blank years descending", () => {
  assert.deepEqual(entryYears(doc), ["2025", "2024"]);
  assert.deepEqual(entryYears({ schemaVersion: 4, dailyEntries: [{ date: "2023-05-05", content: " " }] }), []);
});

test("toMarkdown keeps entry markdown verbatim", () => {
  assert.match(toMarkdown({ schemaVersion: 4, dailyEntries: [{ date: "2025-01-02", content: "# Plan\n" }] }, null), /\n\n# Plan\n$/);
});
