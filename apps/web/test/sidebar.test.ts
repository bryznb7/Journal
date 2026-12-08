import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { readCollapsed, showCollapsed, writeCollapsed } from "../lib/sidebar";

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

test("showCollapsed marks the root element the way theme-bootstrap.js does before first paint", () => {
  const root = { dataset: {} as DOMStringMap };
  showCollapsed(root, true);
  assert.equal(root.dataset.sidebar, "collapsed");
  showCollapsed(root, false);
  assert.equal("sidebar" in root.dataset, false);
  const script = readFileSync(new URL("../public/theme-bootstrap.js", import.meta.url), "utf8");
  for (const [stored, expected] of [["1", "collapsed"], ["0", undefined], [null, undefined]] as const) {
    const element = { dataset: {} as DOMStringMap };
    runInNewContext(script, { localStorage: { getItem: (key: string) => key === "daybook:sidebar-collapsed" ? stored : null }, document: { documentElement: element, head: { prepend() {} }, createElement: () => ({ setAttribute() {} }) }, JSON });
    assert.equal(element.dataset.sidebar, expected, `stored ${stored}`);
  }
});
