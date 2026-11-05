import assert from "node:assert/strict";
import test from "node:test";
import { installMode, isIosDevice } from "../lib/install";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36";

test("isIosDevice recognises iPhone and iPad, including iPadOS with a Mac user agent", () => {
  assert.equal(isIosDevice(IPHONE, 5), true);
  assert.equal(isIosDevice(MAC, 5), true);
  assert.equal(isIosDevice(MAC, 0), false);
  assert.equal(isIosDevice(ANDROID, 5), false);
});

test("installMode prefers the browser prompt, then the iOS hint, and hides once installed", () => {
  assert.equal(installMode({ prompt: true, ios: false, standalone: false }), "prompt");
  assert.equal(installMode({ prompt: false, ios: true, standalone: false }), "ios-hint");
  assert.equal(installMode({ prompt: true, ios: true, standalone: false }), "prompt");
  assert.equal(installMode({ prompt: false, ios: false, standalone: false }), "none");
  assert.equal(installMode({ prompt: true, ios: true, standalone: true }), "none");
});
