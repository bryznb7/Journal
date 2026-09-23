import assert from "node:assert/strict";
import test from "node:test";
import { createSearchNavigation, routeIdentity, searchResultHref, thoughtLabel } from "../lib/search";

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

test("routeIdentity changes for query-only browser history transitions", () => {
  assert.notEqual(routeIdentity("/wishlist", "item=7"), routeIdentity("/wishlist", "item=9"));
  assert.equal(routeIdentity("/wishlist", ""), "/wishlist");
});

test("result selection restores search focus after destination heading effects", () => {
  let active = "result";
  const frames: (() => void)[] = [];
  const navigation = createSearchNavigation(
    () => { active = "search"; },
    (callback) => { frames.push(callback); return frames.length; },
    () => {}
  );
  navigation.select("/thoughts/7", "/dashboard");
  navigation.changed("/thoughts/7");
  active = "destination PageHeading";
  assert.equal(active, "destination PageHeading");
  assert.equal(frames.length, 1);
  frames[0]();
  assert.equal(active, "search");
});

test("same-path result selection consumes focus without waiting for a pathname change", () => {
  let focused = 0;
  const frames: (() => void)[] = [];
  const navigation = createSearchNavigation(
    () => { focused++; },
    (callback) => { frames.push(callback); return frames.length; },
    () => {}
  );
  navigation.select("/wishlist?item=9", "/wishlist?item=7");
  navigation.changed("/wishlist?item=9");
  frames[0]();
  navigation.changed("/dashboard");
  assert.equal(focused, 1);
  navigation.select("/wishlist?item=9", "/wishlist?item=9");
  frames[1]();
  navigation.changed("/account");
  assert.equal(focused, 2);
});

test("unrelated route changes and cancellation do not restore stale search focus", () => {
  let focused = 0;
  const frames = new Map<number, () => void>();
  let id = 0;
  const navigation = createSearchNavigation(
    () => { focused++; },
    (callback) => { frames.set(++id, callback); return id; },
    (frame) => { frames.delete(frame); }
  );
  navigation.select("/thoughts/7", "/dashboard");
  navigation.changed("/account");
  navigation.changed("/thoughts/7");
  assert.equal(frames.size, 0);
  navigation.select("/thoughts/7", "/dashboard");
  navigation.cancel();
  navigation.changed("/thoughts/7");
  assert.equal(frames.size, 0);
  navigation.select("/dashboard", "/dashboard");
  assert.equal(frames.size, 1);
  navigation.cancel();
  assert.equal(frames.size, 0);
  assert.equal(focused, 0);
});
