#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BASELINE = path.join(ROOT, "scripts", "comments-baseline.json");

const GENERATED = /^\/\/ Code generated .* DO NOT EDIT\.$/m;

const DIRECTIVES = [
  /^#!/,
  /^\/\/go:(build|embed|generate|linkname)\b/,
  /^\/\/\/\s*<reference\b/,
  /^--\s*name:\s*\w+\s+:\w+/,
  /^#\s*(syntax|escape|check)=/,
  /^\/\/ precache-hash: \w+$/,
];

const SUPPRESSIONS = [
  /^(\/\/|\/\*)\s*eslint-(disable|enable)/,
  /^(\/\/|\/\*)\s*@ts-(expect-error|ignore|nocheck)/,
  /^\/\/\s*(nolint|lint:ignore|lint:file-ignore)\b/,
  /^#\s*shellcheck\s+disable=/,
];

export function languageOf(file) {
  const base = path.posix.basename(file);
  const ext = path.posix.extname(file);
  if (base === "Dockerfile") return "dockerfile";
  if (base === "Caddyfile") return "hash";
  if (file.startsWith(".githooks/")) return "shell";
  if ([".gitignore", ".dockerignore", ".gitattributes"].includes(base)) return "hash";
  if (base.endsWith(".env.example")) return "hash";
  return {
    ".go": "go",
    ".ts": "ts",
    ".tsx": "ts",
    ".js": "ts",
    ".mjs": "ts",
    ".cjs": "ts",
    ".sql": "sql",
    ".sh": "shell",
    ".yaml": "yaml",
    ".yml": "yaml",
    ".css": "css",
    ".ps1": "powershell",
    ".cmd": "cmd",
    ".bat": "cmd",
    ".html": "html",
  }[ext];
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

function lineAt(starts, pos) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function scanC(text, { line = "//", block = true, nested = false, quotes = {}, dollar = false }) {
  const ranges = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (line && text.startsWith(line, i)) {
      let end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      ranges.push([i, end]);
      i = end;
      continue;
    }
    if (block && text.startsWith("/*", i)) {
      let depth = 1;
      let j = i + 2;
      while (j < text.length && depth > 0) {
        if (nested && text.startsWith("/*", j)) {
          depth++;
          j += 2;
        } else if (text.startsWith("*/", j)) {
          depth--;
          j += 2;
        } else j++;
      }
      ranges.push([i, j]);
      i = j;
      continue;
    }
    if (dollar && c === "$") {
      const tag = /^\$([A-Za-z_][A-Za-z_0-9]*)?\$/.exec(text.slice(i, i + 64));
      if (tag) {
        const end = text.indexOf(tag[0], i + tag[0].length);
        i = end < 0 ? text.length : end + tag[0].length;
        continue;
      }
    }
    const quote = quotes[c];
    if (quote) {
      let j = i + 1;
      while (j < text.length) {
        if (quote === "backslash" && text[j] === "\\") j += 2;
        else if (text[j] === c) {
          if (quote === "double" && text[j + 1] === c) j += 2;
          else break;
        } else if (quote !== "raw" && text[j] === "\n") break;
        else j++;
      }
      i = j + 1;
      continue;
    }
    i++;
  }
  return ranges;
}

const WORD_BREAK = new Set([" ", "\t", "\n", ";", "&", "|", "(", ")", "<", ">"]);

function scanShell(text) {
  const ranges = [];
  const heredocs = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\n" && heredocs.length) {
      i++;
      while (heredocs.length) {
        const { tag, strip } = heredocs.shift();
        while (i < text.length) {
          let end = text.indexOf("\n", i);
          if (end < 0) end = text.length;
          const body = text.slice(i, end).replace(/\r$/, "");
          i = end + 1;
          if ((strip ? body.replace(/^\t+/, "") : body) === tag) break;
        }
      }
      continue;
    }
    if (c === "#" && (i === 0 || WORD_BREAK.has(text[i - 1]))) {
      let end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      ranges.push([i, end]);
      i = end;
      continue;
    }
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "<" && text[i + 1] === "<" && text[i + 2] !== "<") {
      const m = /^<<(-?)\s*(['"]?)([A-Za-z_][A-Za-z_0-9]*)\2/.exec(text.slice(i, i + 80));
      if (m) {
        heredocs.push({ tag: m[3], strip: m[1] === "-" });
        i += m[0].length;
        continue;
      }
    }
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (c === '"' || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      i = j + 1;
      continue;
    }
    i++;
  }
  return ranges;
}

function scanHashLines(text, { inline = true, quotes = ['"', "'", "`"] } = {}) {
  const ranges = [];
  let offset = 0;
  for (const raw of text.split("\n")) {
    const lineText = raw.replace(/\r$/, "");
    let quote = null;
    for (let k = 0; k < lineText.length; k++) {
      const c = lineText[k];
      if (quote) {
        if (c === "\\" && quote === '"') k++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === "#" && (k === 0 || /\s/.test(lineText[k - 1]))) {
        if (inline || lineText.slice(0, k).trim() === "") ranges.push([offset + k, offset + lineText.length]);
        break;
      }
      if (quotes.includes(c) && (k === 0 || /[\s:\[{,(=]/.test(lineText[k - 1]))) quote = c;
    }
    offset += raw.length + 1;
  }
  return ranges;
}

function scanYaml(text) {
  const ranges = [];
  let offset = 0;
  let block = null;
  const closeBlock = () => {
    if (block?.shell) for (const [s, e] of scanShell(text.slice(block.start, offset))) ranges.push([block.start + s, block.start + e]);
    block = null;
  };
  for (const raw of text.split("\n")) {
    const lineText = raw.replace(/\r$/, "");
    const indent = lineText.length - lineText.trimStart().length;
    if (block) {
      if (lineText.trim() === "" || indent > block.indent) {
        offset += raw.length + 1;
        continue;
      }
      closeBlock();
    }
    const found = scanHashLines(lineText, { quotes: ['"', "'"] });
    for (const [s, e] of found) ranges.push([offset + s, offset + e]);
    const content = found.length ? lineText.slice(0, found[0][0]) : lineText;
    if (/(:|-)\s+[|>][-+0-9]*\s*$/.test(content) || /^\s*[|>][-+0-9]*\s*$/.test(content)) {
      block = { indent, shell: /^\s*(-\s+)?run:/.test(content), start: offset + raw.length + 1 };
    }
    offset += raw.length + 1;
  }
  closeBlock();
  return ranges;
}

function scanDockerfile(text) {
  return scanHashLines(text, { inline: false });
}

function scanCmd(text) {
  const ranges = [];
  let offset = 0;
  for (const raw of text.split("\n")) {
    const m = /^(\s*)(@?rem\b|::)/i.exec(raw);
    if (m) ranges.push([offset + m[1].length, offset + raw.replace(/\r$/, "").length]);
    offset += raw.length + 1;
  }
  return ranges;
}

function scanHtml(text) {
  const ranges = [];
  const re = /<!--[\s\S]*?-->/g;
  let m;
  while ((m = re.exec(text))) ranges.push([m.index, m.index + m[0].length]);
  const script = /<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  while ((m = script.exec(text))) {
    const start = m.index + m[0].indexOf(">") + 1;
    const inner = m[2];
    const found = m[1].toLowerCase() === "style" ? scanC(inner, { line: null, quotes: { '"': "backslash", "'": "backslash" } }) : tsRanges("inline.js", inner);
    for (const [s, e] of found) ranges.push([start + s, start + e]);
  }
  return ranges;
}

let ts;
function typescript() {
  if (!ts) {
    const require = createRequire(path.join(ROOT, "apps", "web", "package.json"));
    ts = require("typescript");
  }
  return ts;
}

function tsRanges(file, text) {
  const t = typescript();
  const kind = file.endsWith(".tsx") ? t.ScriptKind.TSX : file.endsWith(".ts") ? t.ScriptKind.TS : t.ScriptKind.JSX;
  const source = t.createSourceFile(file, text, t.ScriptTarget.Latest, true, kind);
  const found = new Map();
  const jsxText = [];
  const add = (list) => {
    for (const r of list ?? []) found.set(r.pos, [r.pos, r.end]);
  };
  const visit = (node) => {
    if (node.kind === t.SyntaxKind.JsxText) {
      jsxText.push([node.pos, node.end]);
      return;
    }
    add(t.getLeadingCommentRanges(text, node.pos));
    add(t.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(source)) visit(child);
  };
  visit(source);
  if (text.startsWith("#!")) found.set(0, [0, text.indexOf("\n") < 0 ? text.length : text.indexOf("\n")]);
  return [...found.values()]
    .filter(([s]) => !jsxText.some(([a, b]) => s >= a && s < b))
    .sort((a, b) => a[0] - b[0]);
}

function rangesFor(language, file, text) {
  switch (language) {
    case "go":
      return scanC(text, { quotes: { '"': "backslash", "'": "backslash", "`": "raw" } });
    case "ts":
      return tsRanges(file, text);
    case "sql":
      return scanC(text, { line: "--", nested: true, quotes: { "'": "double", '"': "double" }, dollar: true });
    case "css":
      return scanC(text, { line: null, quotes: { '"': "backslash", "'": "backslash" } });
    case "shell":
      return scanShell(text);
    case "yaml":
      return scanYaml(text);
    case "dockerfile":
      return scanDockerfile(text);
    case "hash":
      return scanHashLines(text, { quotes: ['"', "`"] });
    case "powershell":
      return [...scanC(text.replace(/<#/g, "/*").replace(/#>/g, "*/"), { line: "#", quotes: { '"': "backslash", "'": "double" } })];
    case "cmd":
      return scanCmd(text);
    case "html":
      return scanHtml(text);
    default:
      return [];
  }
}

export function classify(text) {
  const first = text.trimStart();
  if (DIRECTIVES.some((re) => re.test(first))) return "directive";
  if (SUPPRESSIONS.some((re) => re.test(first))) return "suppression";
  return "comment";
}

export function scanText(file, text) {
  const language = languageOf(file);
  if (!language) return null;
  if (language === "go" && GENERATED.test(text)) return null;
  const starts = lineStarts(text);
  return rangesFor(language, file, text).map(([s, e]) => {
    const body = text.slice(s, e).replace(/\r/g, "");
    const line = lineAt(starts, s);
    const endLine = lineAt(starts, Math.max(s, e - 1));
    const before = text.slice(starts[line - 1], s);
    const afterEnd = text.indexOf("\n", e);
    const after = text.slice(e, afterEnd < 0 ? text.length : afterEnd);
    return {
      line,
      endLine,
      text: body,
      kind: classify(body),
      ownLine: before.trim() === "" && after.trim() === "",
    };
  });
}

export function trackedFiles() {
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" });
  return [...new Set(out.split("\0").filter(Boolean))].filter((f) => existsSync(path.join(ROOT, f))).sort();
}

export function scanRepo(files = trackedFiles()) {
  const result = new Map();
  for (const file of files) {
    if (!languageOf(file)) continue;
    const found = scanText(file, readFileSync(path.join(ROOT, file), "utf8"));
    if (found) result.set(file, found.filter((c) => c.kind !== "directive"));
  }
  return result;
}

export function counts(scan) {
  const out = {};
  for (const [file, list] of scan) if (list.length) out[file] = list.length;
  return out;
}

export function readBaseline() {
  return existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
}

export function compare(current, baseline) {
  const grew = [];
  const shrank = [];
  for (const file of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
    const now = current[file] ?? 0;
    const allowed = baseline[file] ?? 0;
    if (now > allowed) grew.push({ file, now, allowed });
    else if (now < allowed) shrank.push({ file, now, allowed });
  }
  return { grew: grew.sort((a, b) => a.file.localeCompare(b.file)), shrank: shrank.sort((a, b) => a.file.localeCompare(b.file)) };
}

export function writeBaseline(data) {
  const sorted = Object.fromEntries(Object.entries(data).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(BASELINE, JSON.stringify(sorted, null, 2) + "\n");
}

function stats(scan) {
  let comments = 0;
  let lines = 0;
  let ownLines = 0;
  const byLanguage = {};
  for (const [file, list] of scan) {
    const language = languageOf(file);
    for (const c of list) {
      const span = c.endLine - c.line + 1;
      comments++;
      lines += span;
      if (c.ownLine) ownLines += span;
      byLanguage[language] ??= { comments: 0, ownLines: 0 };
      byLanguage[language].comments++;
      if (c.ownLine) byLanguage[language].ownLines += span;
    }
  }
  return { files: [...scan.values()].filter((l) => l.length).length, comments, lines, ownLines, byLanguage };
}

function main(argv) {
  const [command = "check", ...rest] = argv;
  if (command === "list") {
    const scan = scanRepo(rest.length ? trackedFiles().filter((f) => rest.some((p) => f === p || f.startsWith(p.replace(/\/?$/, "/")))) : undefined);
    for (const [file, list] of scan) for (const c of list) console.log(`${file}:${c.line}: [${c.kind}] ${c.text.split("\n").join("\n    ")}`);
    return 0;
  }
  if (command === "json") {
    console.log(JSON.stringify(Object.fromEntries(scanRepo()), null, 2));
    return 0;
  }
  if (command === "stats") {
    console.log(JSON.stringify(stats(scanRepo()), null, 2));
    return 0;
  }
  const current = counts(scanRepo());
  const baseline = readBaseline();
  const { grew, shrank } = compare(current, baseline);
  if (grew.length) {
    console.error("New comments are not allowed. Delete them, or move the decision into docs/adr/ (see /delete-comment):");
    for (const g of grew) console.error(`  ${g.file}: ${g.now} comments, baseline allows ${g.allowed}`);
    console.error("Run `node scripts/comments.mjs list <file>` to see them.");
    return 1;
  }
  if (command === "update") {
    writeBaseline(Object.fromEntries(Object.entries(baseline).map(([f, n]) => [f, Math.min(n, current[f] ?? 0)])));
    console.log(`comments baseline: ${Object.values(readBaseline()).reduce((a, b) => a + b, 0)} comments in ${Object.keys(readBaseline()).length} files`);
    return 0;
  }
  if (command !== "check") {
    console.error("usage: node scripts/comments.mjs [check|update|list [paths...]|stats|json]");
    return 2;
  }
  if (shrank.length) {
    console.error("Comments were deleted; lock in the progress with `node scripts/comments.mjs update`:");
    for (const s of shrank) console.error(`  ${s.file}: ${s.now} comments, baseline still allows ${s.allowed}`);
    return 1;
  }
  console.log(`comments: ${Object.values(current).reduce((a, b) => a + b, 0)} left in ${Object.keys(current).length} files, none new`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
