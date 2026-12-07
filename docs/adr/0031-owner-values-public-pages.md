# 0031. Owner-set values on public pages are validated, rendered only as text, and final legal pages fail closed

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

`/`, `/privacy`, `/terms`, `/help` and `/delete-account` show values the operator sets in environment variables: `DAYBOOK_CONTACT_EMAIL` and the `DAYBOOK_LEGAL_*` settings (the landing page names `DAYBOOK_LEGAL_HOST`).
A careless value could inject markup, add parameters or recipients to a `mailto:` link, or publish a legal page with placeholders.

## Decision

`contactEmail` accepts only a plain `name@domain.tld` address with no whitespace, second `@`, `<`, `>`, `"`, `?`, `&`, `,` or `;`, because the address lands in a `mailto:` href and those characters could add mailto parameters.
`legalValues` cleans each legal value, and `PrivacyText` and `TermsText` render owner values only as React text, through `legalShown`, never as HTML.
Cleaning trims Unicode white space (`\p{White_Space}`, the set Go's `strings.TrimSpace` uses) and counts at most 120 code points, because the API refuses `DAYBOOK_SIGNUP_ALLOWLIST=open` unless `config.Load` accepts the same values: if the two rules differed, a value the API accepts could be unset in the web app, and a final `/privacy` would answer 500 with sign-up open.
`apps/api/internal/config/testdata/legal-values.json` holds the cases both rules must agree on; `config_test.go` and `apps/web/test/legal.test.ts` each run them.
The effective date renders as the original string, so `calendarDate` accepts only a real calendar day in `YYYY-MM-DD`.
With `DAYBOOK_LEGAL_STATUS=final`, a missing value makes `legalValues` throw, so the page answers 500 rather than render a placeholder.
The landing page reads the host through the same `legalValues` and `legalShown`, but when `legalValues` throws it names "the person who runs this Dearo" instead (`landingHost`), so an incomplete legal setting never takes the front page down.
Help's invitation link adds only a fixed subject, encoded with `encodeURIComponent`, to the validated address.

## Consequences

An owner who sets `final` before filling every value gets an error page on `/privacy` and `/terms`, by design, while `/` stays up with the fallback wording.
A new owner-set value goes through the same cleaning and is rendered as text.
A change to either rule needs the fixture changed too, and then fails the other side's test until it matches.

## Code

- `apps/web/lib/contact.ts`: `contactEmail`
- `apps/web/lib/legal.ts`: `legalValues`, `legalShown`, `calendarDate`, `trimmed`, `clean`
- `apps/api/internal/config/config.go`: `Load`, `legalValueNames`
- `apps/api/internal/config/testdata/legal-values.json`
- `apps/api/internal/config/config_test.go`: `TestLegalValuesMatchTheWebFixture`
- `apps/web/test/legal.test.ts`
- `apps/web/features/legal/privacy-text.tsx`: `PrivacyText`
- `apps/web/features/legal/terms-text.tsx`: `TermsText`
- `apps/web/features/landing/landing-page.tsx`: `landingHost`
- `apps/web/features/help/help-text.tsx`: `HelpText`
