import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { noticeText, SiteNotice } from "../features/landing/site-notice";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const render = (text: string | null) => renderToStaticMarkup(createElement(SiteNotice, { text }));

test("an unset or blank notice shows nothing", () => {
  assert.equal(noticeText(undefined), null);
  assert.equal(noticeText("  \n "), null);
  assert.equal(render(null), "");
});

test("a notice is plain text, one line, at most 280 characters", () => {
  assert.equal(noticeText("  Saving is\n slow  "), "Saving is slow");
  const long = noticeText("a".repeat(400))!;
  assert.equal(long.length, 280);
  assert.ok(long.endsWith("…"));
  assert.equal(noticeText("a".repeat(280)), "a".repeat(280));
  assert.equal(noticeText("😀".repeat(400)), `${"😀".repeat(279)}…`);
  const html = render("<b>down</b>");
  assert.match(html, /role="status"/);
  assert.ok(html.includes("&lt;b&gt;down&lt;/b&gt;"));
});

test("the landing page reads the notice per request", () => {
  const page = read("app/page.tsx");
  assert.ok(page.includes("await connection()"));
  assert.ok(page.includes("noticeText(process.env.NOWMENT_NOTICE)"));
});
