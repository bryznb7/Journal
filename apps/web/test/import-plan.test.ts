import assert from "node:assert/strict";
import test from "node:test";
import { classify, envelopeBytes, importBody, previewImport, writeBatches, type ImportWrite } from "../lib/import-plan";
import { createVault } from "../lib/vault";
import { open, aad, excerptOf, importJournalKey } from "../lib/crypto";

const stored = new Map([
  ["2024-01-01", "Morning walk."],
  ["2024-01-02", "Long day at work."],
  ["2024-01-03", "  "],
  ["2024-01-04", "Rain and tea, then a film."]
]);
const writtenBytes = (created: number, merged: number, replaced: number, long: string) => {
  const size = (text: string) => envelopeBytes(text) + envelopeBytes(excerptOf(text));
  const version = merged + replaced > 0 ? 256 : 0;
  return created * (size(`New. ${long}`) + 256) + merged * size(`Yours. ${long}\n\nTheirs. ${long}`) + replaced * size(`Theirs. ${long}`) + version;
};
const entries = [
  { date: "2024-01-01", content: "Morning walk.\n" },
  { date: "2024-01-02", content: "Wrote a letter." },
  { date: "2024-01-03", content: "First imported day." },
  { date: "2024-01-04", content: "Rain and tea" },
  { date: "2024-01-05", content: "A new day." }
];

test("skip keeps written days and creates the blank and missing ones", () => {
  const { result, writes } = classify(stored, entries, "skip");
  assert.deepEqual(result, { created: 2, merged: 0, replaced: 0, skipped: 2, identical: 1, tooLong: [] });
  assert.deepEqual(writes.map((write) => [write.date, write.action]), [["2024-01-03", "create"], ["2024-01-05", "create"]]);
});

test("replace sends the imported text and merge joins it below yours", () => {
  assert.deepEqual(classify(stored, entries, "replace").writes.filter((write) => write.action === "replace"), [
    { date: "2024-01-02", action: "replace", content: "Wrote a letter." },
    { date: "2024-01-04", action: "replace", content: "Rain and tea" }
  ]);
  const merged = classify(stored, entries, "merge");
  assert.deepEqual(merged.result, { created: 2, merged: 1, replaced: 0, skipped: 0, identical: 2, tooLong: [] });
  assert.deepEqual(merged.writes.find((write) => write.action === "merge"), { date: "2024-01-02", action: "merge", content: "Long day at work.\n\nWrote a letter." });
});

test("merge takes the imported text when it already holds yours, and refuses a day that would be too long", () => {
  const holds = classify(new Map([["2024-01-01", "Walk"]]), [{ date: "2024-01-01", content: "Walk and talk" }], "merge");
  assert.deepEqual(holds.writes, [{ date: "2024-01-01", action: "merge", content: "Walk and talk" }]);
  const big = "x".repeat(1_100_000);
  const long = classify(new Map([["2024-01-01", big]]), [{ date: "2024-01-01", content: "z".repeat(1_100_000) }], "merge");
  assert.deepEqual(long.result.tooLong, ["2024-01-01"]);
  assert.equal(long.writes.length, 0);
});

test("the preview lists conflicts and counts sealed bytes like the server", () => {
  const preview = previewImport(stored, entries, { used: 5, cap: 9 });
  assert.deepEqual(preview.conflicts, [{ date: "2024-01-02", existingWords: 4, importedWords: 3 }, { date: "2024-01-04", existingWords: 6, importedWords: 3 }]);
  assert.equal(preview.used, 5);
  assert.equal(preview.cap, 9);
  assert.ok(preview.replace.bytes > preview.skip.bytes);
  assert.equal(envelopeBytes(""), 41);
  assert.equal(envelopeBytes("a"), 42);
});

test("the preview measures each text once, however many choices it works out", (context) => {
  const encode = context.mock.method(TextEncoder.prototype, "encode");
  const long = "word ".repeat(200).trim();
  const preview = previewImport(new Map([["2024-01-02", `Yours. ${long}`]]), [{ date: "2024-01-01", content: `New. ${long}` }, { date: "2024-01-02", content: `Theirs. ${long}` }], { used: 0, cap: 9 });
  const seen = encode.mock.calls.map((call) => String(call.arguments[0])).filter((text) => text.length > 1000 && !text.startsWith('"'));
  assert.deepEqual(seen.map((text) => text.split(".")[0]).sort(), ["New", "Theirs", "Yours", "Yours"]);
  assert.equal(new Set(seen).size, 4);
  assert.deepEqual([preview.skip, preview.merge, preview.replace].map((plan) => writtenBytes(plan.created, plan.merged, plan.replaced, long)), [preview.skip.bytes, preview.merge.bytes, preview.replace.bytes]);
});

test("batches hold at most the given days and bytes, in order", () => {
  const writes: ImportWrite[] = Array.from({ length: 30 }, (_, index) => ({ date: `2024-01-${String(index + 1).padStart(2, "0")}`, action: "create", content: "word ".repeat(40) }));
  const batches = writeBatches(writes, 7, 2000);
  assert.deepEqual(batches.flat(), writes);
  assert.ok(batches.every((batch) => batch.length <= 7));
  assert.ok(batches.length > 5);
});

test("the import body seals each day with its action, words and excerpt", async () => {
  const raw = new Uint8Array(32).fill(3);
  const key = await importJournalKey(raw);
  const vault = createVault(key, 7);
  const body = JSON.parse(await importBody(vault, [{ date: "2024-01-02", action: "merge", content: "two words" }], true));
  assert.equal(body.dryRun, true);
  const [entry] = body.entries;
  assert.deepEqual(Object.keys(entry).sort(), ["action", "content", "date", "excerpt", "words"]);
  assert.equal(entry.words, 2);
  assert.equal(await open(key, aad(7, "journal", "2024-01-02"), entry.content), "two words");
  assert.equal(entry.content.length, envelopeBytes("two words"));
});
