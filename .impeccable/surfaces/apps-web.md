---
version: 1
slug: "apps-web"
primary_target: "apps/web"
related_targets: ["apps/web/app/globals.css","apps/web/components/app-shell.tsx","apps/web/features/dashboard/home-view.tsx"]
---

# Nowment signed-in app (apps/web)

## Scope and mode

The whole signed-in app (shell, Home, Journal, Thoughts, Memories, Wishlist, week and year review, Settings, Account) plus the public pages that share its look (landing, auth, legal, help, 404). Mode: Operate. Laptop and phone matter equally.

## Audience and job

One person keeping a private daily journal, usually in the evening, on a laptop at a desk or a phone in bed. The job is to write today's page in as few steps as possible, then glance at the week, a past-year memory, goals and recent thoughts. Owner feedback on the earlier Moleskine and Open Planner builds: too many boxes and numbers, hard to move around on the phone, cold or plain, confusing buttons and words; the owner asked for professional, attractive, friendly and modern.

## Constraints

Keep every behaviour, route, autosave/draft/conflict rule, accessibility contract and the `nowment` internal names. Light and dark are both shipped and follow the Appearance choice. No image generation: code-led build.

## Direction contract

THESIS: Every day is one leaf of a tear-off desk day calendar: Home opens on today's leaf, already writable, with the week and the earlier days as a rail beside it. It refuses the category's card wall of KPI tiles, streak counters and heatmap boxes, and the Open Planner's gridded desk, index tabs and underlined text actions.

OWN-WORLD: A cool neutral ground (#f3f4f6) with a flat panel grey (#eceef1) for the sidebar and secondary panels; white leaves (#ffffff, 1px hairline #e5e7eb, radius 4px top and 12px bottom, one soft two-layer shadow) with a perforated top edge and stacked edges beneath; ink #1c1c1e, muted #5f6672, field outlines #7d8490. Calendar colour with real jobs: red #d93a3f for today, written-day dots and Sundays (text #b42a30), blue #2a64cf for Saturdays and the 2px focus ring. Section accents (Journal red, Thoughts blue, Memories amber #c98a12, Wishlist green #2f8a5f) are 6 to 8px dots only; no side stripes. Figtree for the interface and the 800-weight date numeral, Literata for what people write and read, on 36px ruled lines. One ink-filled primary per view; secondary actions are outlined or plain buttons with chevrons. Night: ground #121417, leaves #1c1f24, ink #eceef1, red and blue lifted for contrast.

STORY: The visitor sees today's numeral, today's question and a ruled leaf with the cursor in it, writes a line without going anywhere, and reads beside it how the last seven days went in words, what they wrote a year ago and the earlier days, with goals and latest thoughts below. Writing today takes one step; nothing counts streaks.

FIRST VIEWPORT: Laptop: a 248px labelled sidebar on the panel grey (leaf mark and wordmark, search with Ctrl K, Home, Journal, Thoughts, Memories, Wishlist, a Reviews group, Settings and the account at the foot), then today's perforated leaf: "Week 49 · Day 336 of 365", the 128px numeral with weekday, month and a red Today mark, today's question with "Another question", the ruled Literata writing area, the save state and an outlined "Open full page". Beside it a leaf rail: "Last 7 days" (day strip with Saturday blue, Sunday red, today topped in red, word totals, one sentence), "A year ago today", "Earlier days". Goals and Latest thoughts sit below. 768 to 1023px: an 88px labelled icon rail. Phone: a 56px top bar (wordmark, search, account), today's leaf full width with an 88px numeral, the rail stacked below, and a fixed five-tab bottom bar.

FORM: Day Leaf, a tear-off desk day calendar (himekuri) with one leaf per day; chosen by the owner from Impeccable's decision round, per-screen variants picked by reviewer and picker agents (docs/superpowers/specs/2026-12-02-day-leaf-redesign-design.md); seed:8b1dbc999ce5e66a.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Memorable moment

Opening Nowment to today's torn-off leaf, the big date numeral in the corner and the cursor already on its ruled lines.

## Unresolved decisions

None open. Builder calls are listed in docs/superpowers/specs/2026-12-02-day-leaf-redesign-design.md.
