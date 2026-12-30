# Why a stale session looks signed in

The landing page at `/` has to decide between two things before it knows who is asking: the public page, or the way into the journal.
It uses the session cookie as a hint, and the hint can be wrong.

## What the visitor sees

With the `nowment_session` cookie, or `daybook_session` from before the rename, `/` shows "Opening Nowment…" and redirects on the client to the mapped legacy hash or `/dashboard`; the cookie is only a hint and the shell still verifies the session.
Signed-out visitors with a legacy hash are mapped the same way and then sent to sign-in.

## Why the cookie is not cleared

A stale `nowment_session` cookie is never cleared (the Middleware 401 does not clear it, and sign-out runs behind Middleware); the usual cause is a password reset or change on another device.
Until the visitor signs in again or the cookie expires (at most 30 days), `/` and the wordmark lead to `/sign-in`.
A stale `daybook_session` cookie does go, on the first API request that carries it: the API clears the old name whether or not its session is still live ([ADR 0098](../adr/0098-internal-names-are-nowment.md)).
Auth pages never redirect on the cookie.
A redirect on the cookie from the sign-in page would send such a visitor back and forth with no way to sign in.

## The installed app

When the page runs as an installed app (`display-mode: standalone`, or `navigator.standalone` on iOS), a signed-out `/` without a hash is replaced with `/sign-in` by `features/landing/standalone-redirect.tsx`, so the landing page is only for browser visitors; it flashes briefly first, because the server cannot tell whether the app is installed.
