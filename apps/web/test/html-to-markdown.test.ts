import assert from "node:assert/strict";
import test from "node:test";
import { decodeEntities, htmlToMarkdown, looksLikeHtml } from "../lib/html-to-markdown";
import { parseMarkdown } from "../lib/markdown";

test("paragraphs, line breaks, bold, italic, lists, links and headings become Markdown", () => {
  const html = "<p>First day at the <strong>new</strong> studio.</p><p>Notes:<br>bring <em>keys</em> &amp; <b>badge</b> <i>today</i></p>"
    + "<ul><li>Paint</li><li>Brushes<ul><li>Round</li></ul></li></ul><ol><li>Sketch</li><li><p>Ink</p></li></ol>"
    + "<h2>Later</h2><h6>Small</h6><div>See <a href=\"https://example.com/studio\">the studio site</a>.</div>";
  assert.equal(htmlToMarkdown(html), [
    "First day at the **new** studio.",
    "Notes:\nbring *keys* & **badge** *today*",
    "- Paint\n- Brushes\n  - Round",
    "1. Sketch\n2. Ink",
    "## Later",
    "###### Small",
    "See [the studio site](https://example.com/studio)."
  ].join("\n\n"));
});

test("unsafe links keep only their text, and scripts, styles and comments are dropped", () => {
  assert.equal(htmlToMarkdown("<p><a href=\"javascript:alert(1)\">this</a> and <a href='data:text/html,x'>that</a></p>"), "this and that");
  assert.equal(htmlToMarkdown("<p><a href=\"https://example.com/a(b)\">paren</a> <a href=\"https://example.com/x\">[x]</a> <a>none</a></p>"), "paren [x] none");
  assert.equal(htmlToMarkdown("<p>Kept</p><script>alert('<p>x</p>')</script><style>p{color:red}</style><!-- note --><template><p>t</p></template><noscript>n</noscript>"), "Kept");
  assert.equal(htmlToMarkdown("<html><head><title>Title</title><meta charset=\"utf-8\"></head><body><p>Body</p></body></html>"), "Body");
  assert.equal(htmlToMarkdown("<p>a<SCRIPT>bad</ScRiPt>b</p>"), "ab");
  assert.equal(htmlToMarkdown("<p title=\"a > b\">quoted &gt; attribute</p>"), "quoted > attribute");
});

test("entities are decoded and the result is text, never markup", () => {
  assert.equal(decodeEntities("&lt;b&gt; &amp;amp; &quot;q&quot; &#39;s&apos; &#x263A; &#9731; &nbsp;x &bogus; &#0; &#xD800;"), "<b> &amp; \"q\" 's' ☺ ☃  x &bogus; � �");
  const markdown = htmlToMarkdown("<p>&lt;img src=x onerror=alert(1)&gt;</p>");
  assert.equal(markdown, "<img src=x onerror=alert(1)>");
  assert.deepEqual(parseMarkdown(markdown), [{ type: "p", children: [{ type: "text", text: "<img src=x onerror=alert(1)>" }] }]);
});

test("whitespace collapses as HTML does and unclosed tags still give text", () => {
  assert.equal(htmlToMarkdown("<p>  one\n   two\t three </p>\n\n<p>four</p>"), "one two three\n\nfour");
  assert.equal(htmlToMarkdown("<p>one<p>two<div>three</div>"), "one\n\ntwo\n\nthree");
  assert.equal(htmlToMarkdown("<p><b> spaced </b>word</p>"), "**spaced** word");
  assert.equal(htmlToMarkdown("<ul><li>one<li>two</ul>"), "- one\n- two");
  assert.equal(htmlToMarkdown("plain <b>unclosed"), "plain **unclosed**");
  assert.equal(htmlToMarkdown("a < b and c<3"), "a < b and c<3");
  assert.equal(htmlToMarkdown("<p>line<br><br><br><br>gap</p>"), "line\n\ngap");
  assert.equal(htmlToMarkdown("<img src=\"photo.jpg\"><p></p><br>"), "");
});

test("only text holding a tag is read as HTML", () => {
  assert.equal(looksLikeHtml("<p>x</p>"), true);
  assert.equal(looksLikeHtml("line<br/>break"), true);
  assert.equal(looksLikeHtml("I <3 this, 2 < 3"), false);
  assert.equal(looksLikeHtml("plain text"), false);
});
