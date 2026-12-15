import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorMode } from "../components/editor-mode";
import { Markdown } from "../components/markdown";
import { linkAddress, markdownToPlain, parseInline, parseMarkdown, safeHref } from "../lib/markdown";

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

test("paragraphs keep single line breaks and split on blank lines", () => {
  assert.equal(html("one\ntwo\n\nthree"), '<div class="markdown"><p>one<br/>two</p><p>three</p></div>');
});

test("inline marks", () => {
  assert.equal(html("**bold** and *it* and _it2_ and ~~gone~~ and `x*y*`"),
    '<div class="markdown"><p><strong>bold</strong> and <em>it</em> and <em>it2</em> and <del>gone</del> and <code>x*y*</code></p></div>');
  assert.equal(html("__strong__ **with *nested* em**"), '<div class="markdown"><p><strong>strong</strong> <strong>with <em>nested</em> em</strong></p></div>');
});

test("ordinary punctuation is not read as emphasis", () => {
  for (const text of ["2 * 3 * 4", "snake_case_name and file_name.txt", "a ** b", "price_list_2026", "**", "*"]) {
    assert.deepEqual(parseInline(text), [{ type: "text", text }], text);
  }
});

test("headings, rules, quotes and code blocks", () => {
  assert.equal(html("# Title\n## Sub ##\n---\n> quoted\n> **line**"),
    '<div class="markdown"><h3>Title</h3><h4>Sub</h4><hr/><blockquote><p>quoted<br/><strong>line</strong></p></blockquote></div>');
  assert.equal(html("```\n**not bold**\n<b>x</b>\n```\nafter"), '<div class="markdown"><pre><code>**not bold**\n&lt;b&gt;x&lt;/b&gt;</code></pre><p>after</p></div>');
  assert.equal(html("~~~\nopen fence runs to the end"), '<div class="markdown"><pre><code>open fence runs to the end</code></pre></div>');
  assert.equal(parseMarkdown("###### six")[0].type, "heading");
});

test("a hashtag at the start of a line is not a heading", () => {
  assert.deepEqual(parseMarkdown("#gratitude today"), [{ type: "p", children: [{ type: "text", text: "#gratitude today" }] }]);
});

test("lists, numbered lists and tasks", () => {
  assert.equal(html("- one\n- two\n  still two\n* three"), '<div class="markdown"><ul><li>one</li><li>two<br/>still two</li><li>three</li></ul></div>');
  assert.equal(html("3. c\n4. d"), '<div class="markdown"><ol start="3"><li>c</li><li>d</li></ol></div>');
  assert.equal(html("- [ ] call mum\n- [x] water plants"),
    '<div class="markdown"><ul><li class="task"><input type="checkbox" disabled="" aria-label="Not done"/> call mum</li><li class="task"><input type="checkbox" disabled="" aria-label="Done" checked=""/> water plants</li></ul></div>');
  assert.equal(html("- plain\n- [ ] task"), '<div class="markdown"><ul><li>plain</li><li class="task"><input type="checkbox" disabled="" aria-label="Not done"/> task</li></ul></div>');
  assert.equal(html("- a\n1. b"), '<div class="markdown"><ul><li>a</li></ul><ol><li>b</li></ol></div>');
});

test("links: only http, https and mailto, opened in a new tab without a referrer", () => {
  assert.equal(html("[site](https://example.com/a?b=1)"),
    '<div class="markdown"><p><a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer nofollow">site</a></p></div>');
  assert.equal(html("see https://example.com/x."), '<div class="markdown"><p>see <a href="https://example.com/x" target="_blank" rel="noopener noreferrer nofollow">https://example.com/x</a>.</p></div>');
  assert.equal(html("[mail](mailto:me@example.com)"), '<div class="markdown"><p><a href="mailto:me@example.com" target="_blank" rel="noopener noreferrer nofollow">mail</a></p></div>');
  for (const href of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "/relative", "vbscript:x", "file:///etc/passwd"]) {
    assert.equal(safeHref(href), null, href);
    assert.doesNotMatch(html(`[x](${href})`), /<a /, href);
  }
});

test("on paper a link keeps its address after its text, once", () => {
  const link = (text: string, href: string) => ({ href, children: parseInline(text) });
  assert.equal(linkAddress(link("site", "https://example.com/a")), "https://example.com/a");
  assert.equal(linkAddress(link("https://example.com/a", "https://example.com/a")), null);
  assert.equal(linkAddress(link("mail me", "mailto:me@example.com")), "me@example.com");
  assert.equal(linkAddress(link("me@example.com", "mailto:me@example.com")), null);
  assert.equal(linkAddress(link("**site**", "https://example.com")), "https://example.com");
  const paper = (text: string) => renderToStaticMarkup(createElement(Markdown, { text, linkAddresses: true }));
  assert.equal(paper("[site](https://example.com/a) and https://example.com/b"),
    '<div class="markdown"><p><a href="https://example.com/a" target="_blank" rel="noopener noreferrer nofollow">site</a><span class="link-address"> (https://example.com/a)</span> and <a href="https://example.com/b" target="_blank" rel="noopener noreferrer nofollow">https://example.com/b</a></p></div>');
  assert.match(paper("- [ ] [list](https://example.com/l)\n> [quote](mailto:q@example.com)"), /\(https:\/\/example\.com\/l\)[\s\S]*\(q@example\.com\)/);
  assert.doesNotMatch(html("[site](https://example.com/a)"), /link-address/);
});

test("stored HTML stays text", () => {
  const out = html('<script>alert(1)</script> <img src=x onerror="alert(1)"> **<b>hi</b>**');
  assert.doesNotMatch(out, /<script|<img|<b>/);
  assert.match(out, /&lt;script&gt;/);
});

test("quotes nest only so deep", () => {
  const blocks = parseMarkdown(">>>>>>>> deep");
  let depth = 0;
  let block = blocks[0];
  while (block.type === "quote") { depth++; block = block.children[0]; }
  assert.ok(depth <= 4, `depth ${depth}`);
});

test("a long entry is read in linear time", () => {
  const text = Array.from({ length: 20000 }, (_, i) => `line ${i} with **bold** and \`code\` and https://example.com/${i} and *em*`).join("\n");
  const started = performance.now();
  const blocks = parseMarkdown(text);
  assert.equal(blocks.length, 1);
  assert.ok(performance.now() - started < 2000, "parsing 20 000 marked-up lines took too long");
  const unmatched = "*".repeat(1) + "a ".repeat(200000);
  const t0 = performance.now();
  parseInline(unmatched);
  assert.ok(performance.now() - t0 < 2000, "an unmatched mark across a long line took too long");
});

test("previews drop the marks and keep the words", () => {
  assert.equal(markdownToPlain("# Today\n> **Grateful** for [tea](https://tea.example) and `code`\n- [ ] call mum\n- [x] walk\n---\n```\nx\n```"),
    "Today\nGrateful for tea and code\n☐ call mum\n☑ walk\nx");
  assert.equal(markdownToPlain("#tag stays, 2 * 3 stays, snake_case stays"), "#tag stays, 2 * 3 stays, snake_case stays");
});

test("the journal and thought editors offer Write and Read, and previews use the plain text", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  for (const path of ["features/journal/day-editor.tsx", "features/thoughts/thought-editor-page.tsx"]) {
    const src = read(path);
    assert.match(src, /<EditorMode /, path);
    assert.match(src, /<Markdown /, path);
  }
  assert.match(read("features/thoughts/thought-list-page.tsx"), /markdownToPlain\(preview\)/);
  assert.match(read("features/memories/memories-view.tsx"), /markdownToPlain\(item\.excerpt\)/);
  assert.match(read("features/dashboard/home-view.tsx"), /markdownToPlain\(first\.excerpt\)/);
});

test("the journal and the thought editor show the same Formatting button and marks", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const mode = (formatting?: boolean) => renderToStaticMarkup(createElement(EditorMode, { view: "write", onChange: () => {}, formatting }));
  assert.match(mode(), /<button type="button" class="format-help-button" aria-expanded="false" aria-controls="format-help"><svg[^>]*>.*?<\/svg>Formatting<\/button>/);
  assert.match(mode(), /<div id="format-help" class="format-help-pop" role="region" aria-label="Formatting help" hidden=""><div class="format-guide">/);
  assert.ok(!mode().includes("<details"));
  assert.ok(!mode(false).includes("Formatting"));
  assert.match(mode(false), /aria-label="Editor view"/);
  assert.match(read("features/journal/day-editor.tsx"), /<EditorMode [^>]*formatting=\{false\}/);
  assert.ok(!read("features/thoughts/thought-editor-page.tsx").includes("formatting={false}"));
  assert.ok(!/\.modes details/.test(read("features/journal/day-editor.module.css")));
  const journal = read("features/journal/day-editor.tsx");
  assert.match(journal, /\{leafIcons\.format\}|\{formatIcon\}/);
  assert.match(journal, /<FormatGuide \/>/);
  assert.match(journal, /<PlaceControl [^>]*compact \/>/);
  assert.match(journal, /<MediaStrip [^>]*compact \/>/);
});
