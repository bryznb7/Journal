# 0041. The two-factor setup QR code is drawn in the browser as a black-on-white SVG path

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Two-factor setup shows the `otpauth://` link as a QR code for an authenticator app to scan.
The link carries the secret, so it must not go to an image service, and the code must scan from a phone screen in either theme.

## Decision

`qrMatrix` encodes the link with `qrcode-generator` in byte mode at error-correction level M.
The API percent-encodes the link, so it is ASCII and byte mode encodes it exactly, and level M survives a scuffed screen.
`qrPath` draws every dark module as one SVG path of unit squares, and the caller adds the quiet zone through the `viewBox`.
The QR code stays black on white in both themes, because scanners need the contrast: `QrCode` gives the white backdrop and the path explicit `fill` values and `stroke="none"`, so no theme colour or inherited stroke reaches them.
`lib/qr.ts` is kept apart from `lib/two-factor.ts`, so the sign-in page does not load the QR library.

## Consequences

A dark-theme rule must never recolour `.qr` in `account.module.css` or the SVG inside it.
If the API stopped percent-encoding the link, byte mode would need revisiting for non-ASCII labels.

## Code

- `apps/web/lib/qr.ts`: `qrMatrix`, `qrPath`
- `apps/web/features/account/two-factor-card.tsx`: `QrCode`, `TwoFactorCard`
- `apps/web/features/account/account.module.css`: `.qr`
