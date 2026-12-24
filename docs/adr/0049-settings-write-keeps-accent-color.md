# 0049. Every settings write still sends the legacy accentColor

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0028](0028-response-shape-fixtures.md).

## Context

The browser no longer offers or uses an accent colour, but the API and backups keep the historical `accentColor` setting for compatibility.
`ParseUpdate` in `apps/api/internal/settings/settings.go` refuses a settings write that lacks `appearanceMode` or `accentColor` ("Invalid settings.").

## Decision

Every settings write from the browser sends the stored `accentColor` back unchanged next to the field it changes; `appearanceBody` in `apps/web/lib/theme.ts` builds `{ appearanceMode, accentColor }` and leaves `birthDate` out, for `createAppearanceChoice` and for every other save without a birth date change (ADR 0089).

## Consequences

Dropping `accentColor` from a write, because the browser ignores it, makes every appearance change fail with a 400.
Removing the field needs an API release that accepts writes without it first, and only then a web release that stops sending it.

## Code

- `apps/web/lib/theme.ts`: `appearanceBody`, `createAppearanceChoice`
- `apps/api/internal/settings/settings.go`: `ParseUpdate`
- `apps/web/test/theme.test.ts`: test "appearance choice waits for loaded settings, skips an unchanged mode and omits birth date"
