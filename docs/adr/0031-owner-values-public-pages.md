# 0031. Owner-set values on public pages are validated, rendered only as text, and final legal pages fail closed

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

`/`, `/privacy`, `/terms`, `/help` and `/delete-account` show values the operator sets in environment variables: `DAYBOOK_CONTACT_EMAIL` and the `DAYBOOK_LEGAL_*` settings (the landing page names `DAYBOOK_LEGAL_HOST`).
A careless value could inject markup, add parameters or recipients to a `mailto:` link, or publish a legal page with placeholders.

## Decision

`contactEmail` accepts only a plain `name@domain.tld` address with no whitespace, second `@`, `<`, `>`, `"`, `?`, `&`, `,` or `;`, because the address lands in a `mailto:` href and those characters could add mailto parameters.
`legalValues` cleans each legal value, and `PrivacyText` and `TermsText` render owner values only as React text, through `legalShown`, never as HTML.
The effective date renders as the original string, so `calendarDate` accepts only a real calendar day in `YYYY-MM-DD`.
With `DAYBOOK_LEGAL_STATUS=final`, a missing value makes `legalValues` throw, so the page answers 500 rather than render a placeholder.
The landing page reads the host through the same `legalValues` and `legalShown`, but when `legalValues` throws it names "the person who runs this Dearo" instead (`landingHost`), so an incomplete legal setting never takes the front page down.
Help's invitation link adds only a fixed subject, encoded with `encodeURIComponent`, to the validated address.

## Consequences

An owner who sets `final` before filling every value gets an error page on `/privacy` and `/terms`, by design, while `/` stays up with the fallback wording.
A new owner-set value goes through the same cleaning and is rendered as text.

## Code

- `apps/web/lib/contact.ts`: `contactEmail`
- `apps/web/lib/legal.ts`: `legalValues`, `legalShown`, `calendarDate`
- `apps/web/features/legal/privacy-text.tsx`: `PrivacyText`
- `apps/web/features/legal/terms-text.tsx`: `TermsText`
- `apps/web/features/landing/landing-page.tsx`: `landingHost`
- `apps/web/features/help/help-text.tsx`: `HelpText`
