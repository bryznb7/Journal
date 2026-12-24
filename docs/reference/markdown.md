# Markdown

Use this page to look up which Markdown Nowment reads and where it is shown as formatted or plain text.

## "Write" and "Read"

- The journal page (not Home's today page, which links to it with "Open full page") and the thought editor show `EditorMode` (`components/editor-mode.tsx`): Write shows the text box, Read hides it (`hidden`) and shows the same text through `Markdown` (`components/markdown.tsx`); Write is the default each time and autosave is unaffected.
- `EditorMode` takes a `formatting` prop: the journal passes `formatting={false}` and shows its own Formatting popover beside History, and the thought editor, which shows `EditorMode` in its foot, keeps the built-in "Formatting" button (the format icon and the word), whose popover ("Formatting help") holds the same `FormatGuide` (`components/format-guide.tsx`: a note, the marks with their meaning, and the empty-line rule) as the journal's.

## What is parsed

- `lib/markdown.ts` parses into a tree that `Markdown` renders as React elements only, so stored text never becomes HTML, and `safeHref` lets only `http:`, `https:` and `mailto:` links through (new tab, `rel="noopener noreferrer nofollow"`).
  It reads paragraphs with single line breaks kept, `#` headings (rendered from `h3`), bold, italic (not inside words), strike, inline and fenced code, quotes to four levels, bullet, numbered and task lists, rules, links and bare `https://` addresses; a `#tag` is never a heading, and each inline rule's next match is cached so a long entry is read in linear time.
- `Markdown` takes `linkAddresses` for the print view: a link whose text is not its address is followed by `<span class="link-address"> (address)</span>` (`linkAddress` in `lib/markdown.ts`, a `mailto:` link by the bare address).

## Plain text

- The thought list, the memories page (`features/memories/memories-view.tsx`), the Home memory quote and the week review's lines and excerpt show `markdownToPlain` text (marks dropped, task boxes as ☐ and ☑, line breaks kept); the memories excerpt arrives with whitespace collapsed, so it cannot keep block structure.
- Version history keeps the raw text; only its list excerpts collapse whitespace, like the memories excerpt.
