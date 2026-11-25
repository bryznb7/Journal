# Markdown Reading Design

## Goal and boundary

**Problem:** journal entries and thoughts are written in a plain text box, and people already type Markdown out of habit (`**`, `#`, `- [ ]`), which shows up raw everywhere it is read back. The Markdown export already treats entries as Markdown.

**For:** a signed-in user rereading what they wrote.

**In scope:**
- A Write / Read switch above the journal text and the thought text. Read shows the same text formatted; Write is the text box as today. Saving does not change.
- A Formatting note listing what is understood.
- Previews (thought cards, memories, the Home "On this day" quote) show the words without the marks.

**Out of scope:** a rich-text editor, toolbars, images, tables, raw HTML, footnotes, changing what is stored.

## Reader

`lib/markdown.ts` parses text into a tree; `components/markdown.tsx` turns it into React elements. Stored text never becomes HTML, so `<script>` stays text, and only `http:`, `https:` and `mailto:` links become links, opened in a new tab with `rel="noopener noreferrer nofollow"`.

Understood: paragraphs (a single line break stays a break, as in the text box), `#` to `######` headings (rendered from `h3`, since the page owns `h1` and `h2`), `**bold**` and `__bold__`, `*italic*` and `_italic_` (not inside words, so `snake_case` stays), `~~strike~~`, `` `code` ``, fenced code, `>` quotes (four levels at most), `-`, `*`, `+` and `1.` lists, `- [ ]` and `- [x]` tasks (read-only checkboxes), `---` rules, `[words](https://…)` and bare `https://` addresses. A `#tag` at the start of a line is not a heading.

Each inline rule's next match is cached and only searched again once the reader passes it, so a long entry is read in linear time.

Previews use `markdownToPlain`, which drops heading, quote and fence marks and the inline marks, turns task boxes into ☐ and ☑, and keeps line breaks.

## Acceptance

1. Read shows formatted text; Write shows the text box with the same text; autosave and drafts behave as before.
2. HTML in an entry is shown as text, and `javascript:` or `data:` links are not links.
3. Ordinary punctuation (`2 * 3`, `snake_case`) is unchanged.
4. Previews show no Markdown marks.
5. `bash scripts/ci.sh` passes.

## Decisions (Claude's call, owner can override)

- Write is the default view each time an editor opens; the choice is not remembered.
- Version history keeps the raw text, since it is for restoring exact text.
- No new dependency: the reader is about 200 lines with tests, and owning it keeps the HTML-free guarantee simple to check.
