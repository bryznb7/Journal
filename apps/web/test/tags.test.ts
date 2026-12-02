import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isTagWord, parseTags, removeTag, tagQuery } from "../lib/tags";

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

test("isTagWord accepts one whole hashtag only", () => {
  for (const word of ["#home", "#Home", "#diy-2", "#a_b"]) assert.equal(isTagWord(word), true, word);
  for (const word of ["home", "#3d", "#", "#home.", "#a b", `#${"a".repeat(51)}`]) assert.equal(isTagWord(word), false, word);
});

test("removeTag drops the hash from that tag only, wherever it appears", () => {
  assert.equal(removeTag("#Work today, #work-life and #homework #work", "work"), "Work today, #work-life and #homework work");
  assert.equal(removeTag("a&#work stays", "work"), "a&#work stays");
});
