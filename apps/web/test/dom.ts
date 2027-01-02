import { JSDOM } from "jsdom";

const { window } = new JSDOM("<!doctype html><html lang=\"en\"><body></body></html>", { url: "https://nowment.test/", pretendToBeVisual: true });

const globals = {
  window,
  self: window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  localStorage: window.localStorage,
  sessionStorage: window.sessionStorage,
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true
};

for (const [name, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
