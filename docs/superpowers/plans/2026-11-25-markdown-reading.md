# Markdown Reading Plan

Spec: `docs/superpowers/specs/2026-11-25-markdown-reading-design.md`.

1. **Reader.** `apps/web/lib/markdown.ts` (`parseMarkdown`, `parseInline`, `safeHref`, `markdownToPlain`) and `components/markdown.tsx`; tests for each construct, unsafe links, HTML as text, quote depth and linear time.
2. **Switch.** `components/editor-mode.tsx` (Write / Read with `aria-pressed`, Formatting note) in `features/journal/journal-page.tsx` and `features/thoughts/thought-editor-page.tsx`.
3. **Previews.** `markdownToPlain` in the thought list, memories and the Home quote.
4. **Styles.** `.editor-mode`, `.format-help`, `.markdown` in `globals.css`, light and dark from the existing tokens.
5. **Docs.** `docs/codebase/web.md`.
6. **Verify.** `npm test`, web build, a rendered check in both themes; CI on the pull request.
