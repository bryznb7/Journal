import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  assert.equal(toMarkdown(doc, null), "# Nowment journal\n\n## Tuesday, 31 December 2024\n\nA\n\n## Thursday, 2 January 2025\n\nB\n");
});

test("toMarkdown filters by year", () => {
  assert.equal(toMarkdown(doc, "2025"), "# Nowment journal – 2025\n\n## Thursday, 2 January 2025\n\nB\n");
});

test("AC-6: the download file name is nowment-journal-*", () => {
  assert.ok(readFileSync(new URL("../features/settings/settings-page.tsx", import.meta.url), "utf8").includes("nowment-journal-"));
});

test("entryYears lists non-blank years descending", () => {
  assert.deepEqual(entryYears(doc), ["2025", "2024"]);
  assert.deepEqual(entryYears({ schemaVersion: 4, dailyEntries: [{ date: "2023-05-05", content: " " }] }), []);
});

test("toMarkdown keeps entry markdown verbatim", () => {
  assert.match(toMarkdown({ schemaVersion: 4, dailyEntries: [{ date: "2025-01-02", content: "# Plan\n" }] }, null), /\n\n# Plan\n$/);
});

test("toMarkdown puts a day's place under its heading", () => {
  const placed = {
    schemaVersion: 5,
    dailyEntries: [
      { date: "2025-01-02", content: "Walk", place: { lat: 51.4787, lon: -0.2956, accuracy: 40, label: "Kew Gardens" } },
      { date: "2025-01-03", content: "Train", place: { lat: 48.8566, lon: 2.3522, accuracy: 30, label: "" } },
      { date: "2025-01-04", content: "Home", place: null },
    ],
  };
  assert.equal(
    toMarkdown(placed, null),
    "# Nowment journal\n\n## Thursday, 2 January 2025\n\n*Kew Gardens (51.4787, -0.2956)*\n\nWalk\n\n## Friday, 3 January 2025\n\n*48.8566, 2.3522*\n\nTrain\n\n## Saturday, 4 January 2025\n\nHome\n"
  );
});
