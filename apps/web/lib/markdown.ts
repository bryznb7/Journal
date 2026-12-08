export type Inline =
  | { type: "text"; text: string }
  | { type: "strong" | "em" | "del"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "br" };

type ListItem ={ task: null | "open" | "done"; children: Inline[] };

export type Block =
  | { type: "p"; children: Inline[] }
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { type: "quote"; children: Block[] }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "code"; text: string }
  | { type: "hr" };

const MAX_QUOTE_DEPTH = 4;

const fence = /^\s{0,3}(`{3,}|~{3,})/;
const rule = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const heading = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const quote = /^\s{0,3}>\s?(.*)$/;
const bullet = /^\s*[-*+]\s+(.*)$/;
const numbered = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const task = /^\[([ xX])\]\s+(.*)$/;

function closesFence(line: string, marker: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= marker.length && trimmed === marker[0].repeat(trimmed.length);
}

function startsBlock(line: string): boolean {
  return fence.test(line) || rule.test(line) || heading.test(line) || quote.test(line) || bullet.test(line) || numbered.test(line);
}

export function parseMarkdown(text: string, depth = 0): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const open = fence.exec(line);
    if (open) {
      const marker = open[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !closesFence(lines[i], marker)) body.push(lines[i++]);
      i++;
      blocks.push({ type: "code", text: body.join("\n") });
      continue;
    }
    if (rule.test(line)) { blocks.push({ type: "hr" }); i++; continue; }

    const head = heading.exec(line);
    if (head) {
      blocks.push({ type: "heading", level: head[1].length as 1 | 2 | 3 | 4 | 5 | 6, children: parseInline(head[2]) });
      i++;
      continue;
    }

    if (quote.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && lines[i].trim() && quote.test(lines[i])) inner.push(quote.exec(lines[i++])![1]);
      blocks.push(depth < MAX_QUOTE_DEPTH ? { type: "quote", children: parseMarkdown(inner.join("\n"), depth + 1) } : { type: "p", children: inlineLines(inner) });
      continue;
    }

    const first = bullet.exec(line) ?? numbered.exec(line);
    if (first) {
      const ordered = !bullet.test(line);
      const pattern = ordered ? numbered : bullet;
      const items: ListItem[] = [];
      let current: string[] | null = null;
      const flush = () => {
        if (!current) return;
        const [head, ...rest] = current;
        const box = task.exec(head);
        items.push({ task: box ? (box[1] === " " ? "open" : "done") : null, children: inlineLines(box ? [box[2], ...rest] : current) });
      };
      while (i < lines.length && lines[i].trim()) {
        const item = pattern.exec(lines[i]);
        if (item) { flush(); current = [item[ordered ? 2 : 1]]; }
        else if (startsBlock(lines[i])) break;
        else current!.push(lines[i].trim());
        i++;
      }
      flush();
      blocks.push({ type: "list", ordered, start: ordered ? Number(numbered.exec(line)![1]) : 1, items });
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && (paragraph.length === 0 || !startsBlock(lines[i]))) paragraph.push(lines[i++]);
    blocks.push({ type: "p", children: inlineLines(paragraph) });
  }
  return blocks;
}

function inlineLines(lines: string[]): Inline[] {
  const out: Inline[] = [];
  lines.forEach((line, index) => {
    if (index > 0) out.push({ type: "br" });
    out.push(...parseInline(line.trim()));
  });
  return out;
}

type Rule = { pattern: RegExp; build(match: RegExpExecArray): { node: Inline; length: number } | null };

export function safeHref(href: string): string | null {
  const value = href.trim();
  return /^(https?:\/\/|mailto:)[^\s]+$/i.test(value) ? value : null;
}

export function linkAddress(link: { href: string; children: Inline[] }): string | null {
  const address = link.href.replace(/^mailto:/i, "");
  const text = plainInline(link.children).trim();
  return text === link.href || text === address ? null : address;
}

const TRAILING = /[.,;:!?'"\]]+$/;
const whole = (node: Inline, m: RegExpExecArray) => ({ node, length: m[0].length });

const rules: Rule[] = [
  { pattern: /`([^`\n]+)`/g, build: (m) => whole({ type: "code", text: m[1] }, m) },
  {
    pattern: /\[([^\]\n]+)\]\(([^()\s]+)\)/g,
    build: (m) => {
      const href = safeHref(m[2]);
      return href ? whole({ type: "link", href, children: parseInline(m[1]) }, m) : null;
    }
  },
  {
    pattern: /https?:\/\/[^\s<>()]+/g,
    build: (m) => {
      const href = m[0].replace(TRAILING, "");
      return safeHref(href) ? { node: { type: "link", href, children: [{ type: "text", text: href }] }, length: href.length } : null;
    }
  },
  { pattern: /\*\*(?=\S)([^\n]*?\S)\*\*|__(?=\S)([^\n]*?\S)__(?![\p{L}\p{N}])/gu, build: (m) => whole({ type: "strong", children: parseInline(m[1] ?? m[2]) }, m) },
  { pattern: /~~(?=\S)([^\n]*?\S)~~/g, build: (m) => whole({ type: "del", children: parseInline(m[1]) }, m) },
  { pattern: /\*([^\s*](?:[^*\n]*[^\s*])?)\*|(?<![\p{L}\p{N}_])_([^\s_](?:[^_\n]*[^\s_])?)_(?![\p{L}\p{N}_])/gu, build: (m) => whole({ type: "em", children: parseInline(m[1] ?? m[2]) }, m) }
];

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const push = (value: string) => {
    if (!value) return;
    const last = out[out.length - 1];
    if (last?.type === "text") last.text += value; else out.push({ type: "text", text: value });
  };
  const next: (RegExpExecArray | null | undefined)[] = rules.map(() => undefined);
  let position = 0;
  while (position < text.length) {
    let best = -1;
    for (let r = 0; r < rules.length; r++) {
      if (next[r] === undefined || (next[r] && next[r]!.index < position)) {
        rules[r].pattern.lastIndex = position;
        next[r] = rules[r].pattern.exec(text);
      }
      const found = next[r];
      if (found && (best < 0 || found.index < next[best]!.index)) best = r;
    }
    if (best < 0) break;
    const match = next[best]!;
    const built = rules[best].build(match);
    if (!built) {
      push(text.slice(position, match.index + 1));
      position = match.index + 1;
      continue;
    }
    push(text.slice(position, match.index));
    out.push(built.node);
    position = match.index + built.length;
  }
  push(text.slice(position));
  return out;
}

export function markdownToPlain(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((line) => !fence.test(line) && !rule.test(line));
  return lines.map((line) => {
    let value = line.replace(/^\s{0,3}(?:>\s?)+/, "").replace(/^\s{0,3}#{1,6}\s+/, "").replace(/\s+#+\s*$/, "");
    value = value.replace(/^(\s*)(?:[-*+]|\d{1,9}[.)])\s+\[([ xX])\]\s+/, (_, indent, box) => `${indent}${box === " " ? "☐" : "☑"} `);
    return plainInline(parseInline(value));
  }).join("\n");
}

function plainInline(nodes: Inline[]): string {
  return nodes.map((node) => node.type === "text" || node.type === "code" ? node.text : node.type === "br" ? "\n" : plainInline(node.children)).join("");
}
