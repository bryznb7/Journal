import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PageHead } from "../components/page-head";

test("PageHead marks the section with its index tab inside the heading", () => {
  const html = renderToStaticMarkup(createElement(PageHead, { section: "memories", title: "Memories", sub: "x" }));
  for (const part of ['class="page-bar" data-section="memories"', '<h1 tabindex="-1"><span class="tab" aria-hidden="true"></span>Memories</h1>']) assert.ok(html.includes(part), part);
  assert.ok(!html.includes(" s-"));
  assert.ok(!renderToStaticMarkup(createElement(PageHead, { title: "Settings", sub: "x" })).includes("class=\"tab\""));
});
