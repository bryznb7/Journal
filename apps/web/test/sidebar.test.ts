import assert from "node:assert/strict";
import test from "node:test";
import { readCollapsed, writeCollapsed } from "../lib/sidebar";

test("readCollapsed is true only for the stored value 1", () => {
  assert.equal(readCollapsed({ getItem: () => "1" }), true);
  assert.equal(readCollapsed({ getItem: () => "0" }), false);
  assert.equal(readCollapsed({ getItem: () => null }), false);
  assert.equal(readCollapsed(null), false);
  assert.equal(readCollapsed({ getItem: () => { throw new Error("blocked"); } }), false);
});

test("writeCollapsed stores 1 or 0 and never throws", () => {
  const stored: string[] = [];
  writeCollapsed({ setItem: (key, value) => stored.push(key, value) }, true);
  writeCollapsed({ setItem: (key, value) => stored.push(key, value) }, false);
  assert.deepEqual(stored, ["daybook:sidebar-collapsed", "1", "daybook:sidebar-collapsed", "0"]);
  writeCollapsed(null, true);
  writeCollapsed({ setItem: () => { throw new Error("blocked"); } }, true);
});
