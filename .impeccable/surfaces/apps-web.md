---
version: 1
slug: "apps-web"
primary_target: "apps/web"
related_targets: ["apps/web/app/globals.css","apps/web/components/app-shell.tsx","apps/web/features/dashboard/home-view.tsx"]
---

# Dearo signed-in app (apps/web)

## Scope and mode

The whole signed-in app (shell, Home, Journal, Thoughts, Memories, Wishlist, week and year review, Settings, Account) plus the public pages that share its look (landing, auth, legal, help, 404). Mode: Operate. Laptop and phone matter equally.

## Audience and job

One person keeping a private daily journal, usually in the evening, on a laptop at a desk or a phone in bed. The job is to write today's page in as few steps as possible, then glance at the week, a past-year memory, goals and recent thoughts. Owner feedback on the Moleskine build: too many boxes and numbers, hard to move around on the phone (drawer, no tabs), cold or plain, confusing buttons and words.

## Constraints

Keep every behaviour, route, autosave/draft/conflict rule, accessibility contract and the `daybook` internal names. Light and dark are both shipped and follow the Appearance choice. No image generation: code-led build.

## Direction contract

THESIS: Home is an open two-page spread: today's page on the left, already writable, and your week told in words on the right. It refuses the category's card wall of KPI tiles, streak card and heatmap boxes that the Moleskine Home shipped.

OWN-WORLD: A pale blue-grey desk (#E9EEF2) under a faint 24px grid; bright white pages (radius 16, soft two-layer shadow, a gutter shade where two pages meet); ink #1E2A32, muted #5E6B75. Small coloured index tabs (10x20, radius 3) mark sections: Journal coral #EE6A4D, Thoughts sky #3BA3D9, Memories mustard #E9B949, Wishlist green #34A37F; beyond tabs, colour appears only as the coral caret, focus ring and today marker. Figtree for the interface, Literata for what you write and read, on 32px ruled lines. Primary buttons are ink-filled; secondary actions are underlined text. Dark: a night desk with the same grid, slate pages, the same tabs.

STORY: The visitor sees today's question and a page with the cursor in it, writes a line without going anywhere, and reads on the facing page how the week went, what they wrote a year ago, their goals and latest thoughts. Writing today takes one step.

FIRST VIEWPORT: Laptop: a 232px sidebar on the desk (wordmark, five tabbed nav rows, account at the foot), a pill search at top right, then one spread filling the content area. Left page: weekday in Literata 38/600 with the date and save state beside it, the question after a coral dot, the ruled writing area with the caret, a footer with word count, "Another question" and "Open full page". Right page: greeting, one sentence, a 7-day strip, then "A year ago today", "Goals", "Latest thoughts", each headed by its tab. Phone: top bar (wordmark, search, account), the day strip, today's page full width, the facing page's sections stacked below, and a five-tab bottom bar.

FORM: Open Planner, a one-page-a-day planner with index tabs; second on the ordered list (Impeccable's pick, chosen by the owner over the assigned Line Map). seed:ec6c998958018996

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Memorable moment

Opening Dearo with the cursor already on today's ruled page, the question waiting above it.

## Unresolved decisions

None open. Builder calls are listed in docs/superpowers/specs/2026-12-01-open-planner-redesign-design.md.
