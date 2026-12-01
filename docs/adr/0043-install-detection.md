# 0043. The install button follows what each browser offers

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Chrome, Edge and Android fire `beforeinstallprompt` once per page load and hand over a real install prompt; iPhone and iPad have none and get an "Add to Home Screen" hint; other browsers show nothing.
iPadOS 13 and later report a Mac user agent.
A saved install prompt can be shown only once, and the browser may refuse to show it.

## Decision

`isIosDevice` treats a Macintosh user agent with touch support (`maxTouchPoints > 1`) as iOS, which tells an iPad apart from a real Mac.
`promptInstall` clears the saved event before calling `prompt()`, because it can be used only once.
If the browser refuses to show the prompt, the error is ignored: the button is already gone, and a later `beforeinstallprompt` brings it back.

## Consequences

A user-agent-only check would show iPad users nothing instead of the hint.

## Code

- `apps/web/lib/install.ts`: `isIosDevice`, `promptInstall`
- `apps/web/components/install-button.tsx`: `InstallButton`
