import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseTags, tagQuery } from "../lib/tags";

const rows: { text: string; tags: string[] }[] = JSON.parse(
  readFileSync(new URL("../../api/internal/readmodels/testdata/hashtags.json", import.meta.url), "utf8"),
);

test("parseTags matches every shared fixture row", () => {
  assert.ok(rows.length >= 17);
  for (const row of rows) assert.deepEqual(parseTags(row.text), row.tags, row.text);
});

test("parseTags keeps first-seen order without duplicates", () => {
  assert.deepEqual(parseTags("#b #a #B"), ["b", "a"]);
});

test("tagQuery splits a leading tag from the rest", () => {
  assert.deepEqual(tagQuery("#work standup"), { tag: "work", rest: "standup" });
  assert.deepEqual(tagQuery("#Work"), { tag: "work", rest: "" });
  assert.equal(tagQuery("walk"), null);
  assert.equal(tagQuery("#3"), null);
  assert.equal(tagQuery("#work.x"), null);
});
