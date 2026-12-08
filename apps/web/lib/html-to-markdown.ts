import { safeHref } from "./markdown";

type Element = { tag: string; href: string | null; children: Node[] };
type Node = Element | string;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "template", "noscript", "textarea", "title"]);
const DROP = new Set(["head", "script", "style", "template", "noscript", "textarea", "title"]);
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const LISTS = new Set(["ul", "ol"]);
const BLOCKS = new Set(["address", "article", "aside", "blockquote", "body", "center", "dd", "details", "dialog", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "header", "hr", "html", "li", "main", "nav", "p", "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", ...HEADINGS, ...LISTS]);
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

const MAX_DEPTH = 64;

const TAG_NAME = /[a-zA-Z][a-zA-Z0-9-]*/y;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/g, (match, decimal: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED[name.toLowerCase()] ?? match;
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex ?? "", 16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : String.fromCodePoint(0xfffd);
  });
}

function hrefOf(attributes: string): string | null {
  for (const match of attributes.matchAll(ATTRIBUTE)) {
    if (match[1].toLowerCase() === "href") return decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return null;
}

function tagEnds(html: string): (from: number) => number {
  let failed: Uint8Array | null = null;
  const lastQuote: Record<string, number> = { "\"": html.lastIndexOf("\""), "'": html.lastIndexOf("'") };
  const walk = (from: number, mark: boolean): number => {
    let at = from;
    while (at < html.length && !failed?.[at]) {
      if (mark && failed) failed[at] = 1;
      const char = html[at];
      if (char === ">") return at;
      if (char === "\"" || char === "'") {
        if (at >= lastQuote[char]) return -1;
        at = html.indexOf(char, at + 1) + 1;
        continue;
      }
      at++;
    }
    return -1;
  };
  return (from) => {
    const end = walk(from, false);
    if (end < 0) {
      failed ??= new Uint8Array(html.length);
      walk(from, true);
    }
    return end;
  };
}

function tagAt(html: string, open: number, end: (from: number) => number): { closing: boolean; name: string; attributes: string; next: number } | null {
  const closing = html[open + 1] === "/";
  TAG_NAME.lastIndex = open + (closing ? 2 : 1);
  const name = TAG_NAME.exec(html)?.[0];
  if (!name) return null;
  const from = TAG_NAME.lastIndex;
  const close = end(from);
  return close < 0 ? null : { closing, name, attributes: html.slice(from, close), next: close + 1 };
}

function parse(html: string): Node[] {
  const root: Element = { tag: "#root", href: null, children: [] };
  const stack: Element[] = [root];
  const top = () => stack[stack.length - 1];
  const closeTo = (index: number) => { stack.length = Math.max(1, index); };
  const find = (tag: string, stop?: Set<string>) => {
    for (let index = stack.length - 1; index > 0; index--) {
      if (stack[index].tag === tag) return index;
      if (stop?.has(stack[index].tag)) return -1;
    }
    return -1;
  };
  let text = "";
  const end = tagEnds(html);
  const flush = () => { if (text) top().children.push(decodeEntities(text)); text = ""; };
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) { text += html.slice(at); break; }
    text += html.slice(at, open);
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    const match = tagAt(html, open, end);
    if (!match) {
      if (html[open + 1] === "!" || html[open + 1] === "?") {
        const end = html.indexOf(">", open);
        at = end < 0 ? html.length : end + 1;
      } else {
        text += "<";
        at = open + 1;
      }
      continue;
    }
    flush();
    at = match.next;
    const tag = match.name.toLowerCase();
    if (match.closing) {
      const index = find(tag);
      if (index > 0) closeTo(index);
      continue;
    }
    if (BLOCKS.has(tag)) {
      const paragraph = find("p", new Set(["li", "td", "th", "blockquote", "div"]));
      if (paragraph > 0) closeTo(paragraph);
    }
    if (tag === "li") {
      const item = find("li", LISTS);
      if (item > 0) closeTo(item);
    }
    const element: Element = { tag, href: tag === "a" ? hrefOf(match.attributes) : null, children: [] };
    top().children.push(element);
    if (RAW.has(tag)) {
      const closer = new RegExp(`</${tag}`, "gi");
      closer.lastIndex = at;
      const close = closer.exec(html)?.index ?? -1;
      const end = close < 0 ? -1 : html.indexOf(">", close);
      at = end < 0 ? html.length : end + 1;
      continue;
    }
    if (!VOID.has(tag) && !match.attributes.trimEnd().endsWith("/") && stack.length < MAX_DEPTH) stack.push(element);
  }
  flush();
  return root.children;
}

function edges(text: string): { before: string; core: string; after: string } {
  const start = text.length - text.trimStart().length;
  const core = text.trim();
  return { before: text.slice(0, start), core, after: text.slice(start + core.length) };
}

function wrap(inner: string, mark: string): string {
  const { before, core, after } = edges(inner);
  return core ? `${before}${mark}${core}${mark}${after}` : inner;
}

function inline(nodes: Node[]): string {
  let out = "";
  for (const node of nodes) {
    if (typeof node === "string") { out += node.replace(/[ \t\n\r\f]+/g, " "); continue; }
    if (DROP.has(node.tag)) continue;
    if (node.tag === "br") { out += "\n"; continue; }
    const inner = inline(node.children);
    if (node.tag === "strong" || node.tag === "b") out += wrap(inner, "**");
    else if (node.tag === "em" || node.tag === "i") out += wrap(inner, "*");
    else if (node.tag === "a") out += link(inner, node.href);
    else if (BLOCKS.has(node.tag)) out += `\n${inner}\n`;
    else out += inner;
  }
  return out;
}

function link(inner: string, href: string | null): string {
  const text = inner.replace(/\s+/g, " ").trim();
  const safe = href === null ? null : safeHref(href);
  if (!text || !safe || /[\s()]/.test(safe) || /[[\]]/.test(text)) return inner;
  const { before, after } = edges(inner);
  return `${before}[${text}](${safe})${after}`;
}

function tidy(text: string): string {
  return text.replace(/ {2,}/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function list(element: Element, depth: number): string[] {
  const lines: string[] = [];
  const indent = "  ".repeat(depth);
  let number = 1;
  for (const child of element.children) {
    if (typeof child === "string" ? !child.trim() : DROP.has(child.tag)) continue;
    if (typeof child !== "string" && LISTS.has(child.tag)) { lines.push(...list(child, depth + 1)); continue; }
    const nested: string[] = [];
    const parts: Node[] = [];
    for (const part of typeof child !== "string" && child.tag === "li" ? child.children : [child]) {
      if (typeof part !== "string" && LISTS.has(part.tag)) nested.push(...list(part, depth + 1));
      else parts.push(part);
    }
    const text = tidy(inline(parts)).replace(/\n+/g, `\n${indent}  `);
    const marker = element.tag === "ol" ? `${number++}. ` : "- ";
    if (text) lines.push(`${indent}${marker}${text}`);
    lines.push(...nested);
  }
  return lines;
}

function blocks(nodes: Node[], out: string[]): void {
  let run: Node[] = [];
  const flush = () => {
    const text = tidy(inline(run));
    if (text) out.push(text);
    run = [];
  };
  for (const node of nodes) {
    if (typeof node === "string" || !BLOCKS.has(node.tag) || node.tag === "li") {
      if (typeof node === "string" || !DROP.has(node.tag)) run.push(node);
      continue;
    }
    flush();
    if (HEADINGS.has(node.tag)) {
      const text = tidy(inline(node.children)).replace(/\s*\n\s*/g, " ");
      if (text) out.push(`${"#".repeat(Number(node.tag[1]))} ${text}`);
    } else if (LISTS.has(node.tag)) {
      const lines = list(node, 0);
      if (lines.length) out.push(lines.join("\n"));
    } else {
      blocks(node.children, out);
    }
  }
  flush();
}

export function htmlToMarkdown(html: string): string {
  const out: string[] = [];
  blocks(parse(html), out);
  return out.join("\n\n");
}

export function looksLikeHtml(text: string): boolean {
  const lastClose = text.lastIndexOf(">");
  for (let open = text.indexOf("<"); open >= 0 && open < lastClose; open = text.indexOf("<", open + 1)) {
    TAG_NAME.lastIndex = open + (text[open + 1] === "/" ? 2 : 1);
    if (!TAG_NAME.exec(text)) continue;
    const after = TAG_NAME.lastIndex;
    if (text[after] === ">" || text.startsWith("/>", after) || (/\s/.test(text[after] ?? "") && after < lastClose)) return true;
  }
  return false;
}
