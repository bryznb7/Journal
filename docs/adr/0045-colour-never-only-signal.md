# 0045. Colour is never the only signal

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Some readers cannot tell the accent ramp or the status tones apart, and colour alone says nothing to a screen reader.

## Decision

Streak day marks carry labels, a check for a written day and an outline for today.
Status pills show their text and an icon in the tone colour, and wishlist goals state their status in words, an icon and colour.
Charts use one accent ramp with recessive axes, every heatmap cell and bar has a hover title, and the year heatmap's legend explains its steps.
Sections are told apart by icons and labels, not colour.

## Consequences

A new status, chart or marker needs a text or shape cue besides its colour.

## Code

- `apps/web/app/globals.css`: `.dx-streak`, `.dx-day`, `.pill`, `.wishlist-card`, `.heat`, `.bars-figure`
- `apps/web/components/status-pill.tsx`: `StatusPill`
- `apps/web/components/charts.tsx`: `YearHeatmap`
