import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { themeBootstrap } from "../components/theme-bootstrap";
import { readCollapsed, showCollapsed, writeCollapsed } from "../lib/sidebar";
import { readTextSize, showTextSize, writeTextSize } from "../lib/text-size";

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

test("showCollapsed marks the root element the way the theme bootstrap does before first paint", () => {
  const root = { dataset: {} as DOMStringMap };
  showCollapsed(root, true);
  assert.equal(root.dataset.sidebar, "collapsed");
  showCollapsed(root, false);
  assert.equal("sidebar" in root.dataset, false);
  for (const [stored, expected] of [["1", "collapsed"], ["0", undefined], [null, undefined]] as const) {
    const element = { dataset: {} as DOMStringMap };
    runInNewContext(themeBootstrap, { localStorage: { getItem: (key: string) => key === "daybook:sidebar-collapsed" ? stored : null }, document: { documentElement: element, head: { prepend() {} }, createElement: () => ({ setAttribute() {} }) }, JSON });
    assert.equal(element.dataset.sidebar, expected, `stored ${stored}`);
  }
});

test("the text size is kept per device and marked on the root before first paint", () => {
  assert.equal(readTextSize({ getItem: () => "large" }), "large");
  assert.equal(readTextSize({ getItem: () => "largest" }), "largest");
  assert.equal(readTextSize({ getItem: () => "huge" }), "standard");
  assert.equal(readTextSize({ getItem: () => { throw new Error("blocked"); } }), "standard");
  assert.equal(readTextSize(null), "standard");
  const stored: string[] = [];
  const storage = { setItem: (key: string, value: string) => stored.push(`set ${key} ${value}`), removeItem: (key: string) => stored.push(`remove ${key}`) };
  writeTextSize(storage, "largest");
  writeTextSize(storage, "standard");
  assert.deepEqual(stored, ["set daybook:text-size largest", "remove daybook:text-size"]);
  const root = { dataset: {} as DOMStringMap };
  showTextSize(root, "large");
  assert.equal(root.dataset.textSize, "large");
  showTextSize(root, "standard");
  assert.equal("textSize" in root.dataset, false);
  for (const [saved, expected] of [["large", "large"], ["largest", "largest"], ["huge", undefined], [null, undefined]] as const) {
    const element = { dataset: {} as DOMStringMap };
    runInNewContext(themeBootstrap, { localStorage: { getItem: (key: string) => key === "daybook:text-size" ? saved : null }, document: { documentElement: element, head: { prepend() {} }, createElement: () => ({ setAttribute() {} }) }, JSON });
    assert.equal(element.dataset.textSize, expected, `stored ${saved}`);
  }
});
