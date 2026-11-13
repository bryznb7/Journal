import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sectionIcon } from "../components/icons";
import { PageHead } from "../components/page-head";

test("PageHead renders a plain page-bar with an icon tile", () => {
  const html = renderToStaticMarkup(createElement(PageHead, { icon: sectionIcon("memories"), title: "Memories", sub: "x" }));
  for (const part of ['class="page-bar"', 'class="badge"', "<svg", '<h1 tabindex="-1">Memories</h1>']) assert.ok(html.includes(part), part);
  assert.ok(!html.includes(" s-"));
});
