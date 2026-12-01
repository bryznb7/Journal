# 0032. Markdown is parsed in-house and rendered as React elements only

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

The Read view shows journal entries and thoughts with their Markdown formatting.
Rendering Markdown to an HTML string would turn stored text into a script injection path, and general Markdown libraries pass raw HTML and any link scheme through.
Entries can be long, so inline parsing must not search the text again for every rule at every position.

## Decision

`lib/markdown.ts` is a small reader that builds a tree of blocks and inlines, and `components/markdown.tsx` turns that tree into React elements only, so stored text never becomes HTML: a typed `<script>` stays text.
It covers paragraphs (a single line break stays a break), `#` to `######` headings, bold, italic, strike, inline code, fenced code, quotes, bullet, numbered and task lists, rules, `[links](https://…)` and bare `https://` addresses; anything else reads as the text it is.
`safeHref` lets only `http:`, `https:` and `mailto:` links through, and a link match that is not safe stays text: its first character is emitted as text and matching resumes just after it.
At the same position the earlier inline rule wins, so code and links are read before emphasis inside them.
Each inline rule's next match is cached and searched again only once the cursor passes it, so a long entry is read once per rule.

## Consequences

Nothing renders Markdown with `dangerouslySetInnerHTML`.
New syntax goes into both the parser and the renderer, with tests in `apps/web/test/markdown.test.ts`.
Reordering the inline rules changes how text parses.

## Code

- `apps/web/lib/markdown.ts`: `parseMarkdown`, `parseInline`, `rules`, `safeHref`
- `apps/web/components/markdown.tsx`: `Markdown`
