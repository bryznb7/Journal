import assert from "node:assert/strict";
import test from "node:test";
import { searchResultHref, thoughtLabel } from "../lib/search";

test("thoughtLabel prefers a nonempty title, then first content line, then fallback", () => {
  assert.equal(thoughtLabel({ title: "  A title  ", content: "Body" }), "A title");
  assert.equal(thoughtLabel({ title: "  ", content: "\n  First line  \nSecond line" }), "First line");
  assert.equal(thoughtLabel({ title: null, content: "\n  \n" }), "Untitled thought");
});

test("searchResultHref links each search group to its route", () => {
  assert.equal(searchResultHref("journal", { date: "2026-09-07" }), "/journal/2026-09-07");
  assert.equal(searchResultHref("thoughts", { id: 7 }), "/thoughts/7");
  assert.equal(searchResultHref("wishlist", { id: 9 }), "/wishlist?item=9");
});
