import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SearchPalette } from "../components/search-palette";
import { renderPage } from "./page";

let root: Root;
let opener: HTMLButtonElement;

beforeEach(() => {
  opener = document.body.appendChild(document.createElement("button"));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const show = (open: boolean) => renderPage(root, createElement(SearchPalette, { open, initialQuery: "", dark: false, onClose() {}, onToggleTheme() {} }), { path: "/dashboard", today: "2026-12-31", api: async () => [] });

test("closing search returns to a button that had focus before the shell finished loading", async () => {
  opener.focus();
  await show(false);
  await show(true);
  assert.ok(document.activeElement !== opener);
  await show(false);
  assert.ok(document.activeElement === opener);
});
