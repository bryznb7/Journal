import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SearchPalette } from "../components/search-palette";
import { renderPage } from "./page";

let root: Root;
let opener: HTMLButtonElement;
let heading: HTMLButtonElement;

beforeEach(() => {
  opener = document.body.appendChild(document.createElement("button"));
  heading = document.body.appendChild(document.createElement("button"));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const show = (open: boolean) => renderPage(root, createElement(SearchPalette, { open, opener: { current: opener }, initialQuery: "", dark: false, onClose() {}, onToggleTheme() {} }), { path: "/dashboard", today: "2026-12-31", api: async () => [] });

test("closing search returns to the button that opened it, though the page heading took focus while the page loaded", async () => {
  heading.focus();
  await show(true);
  assert.ok(document.activeElement !== heading);
  await show(false);
  assert.ok(document.activeElement === opener);
});
