# 0031. Owner-set values on public pages are validated, rendered only as text, and legal pages fail closed

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2026-12-10, the draft state was removed and the landing page stopped reading the legal values.

## Context

`/privacy`, `/terms`, `/help` and `/delete-account` show values the operator sets in environment variables: `DAYBOOK_CONTACT_EMAIL` and the `DAYBOOK_LEGAL_*` settings.
A careless value could inject markup, add parameters or recipients to a `mailto:` link, or publish a legal page with placeholders.

## Decision

`contactEmail` accepts only a plain `name@domain.tld` address with no whitespace, second `@`, `<`, `>`, `"`, `?`, `&`, `,` or `;`, because the address lands in a `mailto:` href and those characters could add mailto parameters.
`legalText` and `legalDate` clean each legal value, and `PrivacyText` and `TermsText` render owner values only as React text, never as HTML.
Cleaning trims Unicode white space (`\p{White_Space}`, the set Go's `strings.TrimSpace` uses) and counts at most 120 code points, because the API refuses `DAYBOOK_SIGNUP_ALLOWLIST=open` unless `config.Load` accepts the same values: if the two rules differed, a value the API accepts could be unset in the web app, and a final `/privacy` would answer 500 with sign-up open.
`apps/api/internal/config/testdata/legal-values.json` holds the cases both rules must agree on; `config_test.go` and `apps/web/test/legal.test.ts` each run them.
The effective date renders as the original string, so `legalDate` accepts only a real calendar day in `YYYY-MM-DD`.
The legal pages have no draft state: there is no `DAYBOOK_LEGAL_STATUS`, no draft banner and no placeholder text, because a public page that says it is not yet in effect is not a policy anyone can rely on.
A missing or invalid value makes `legalValues` throw, naming the variable, so the page answers 500 rather than render a placeholder.
The landing page reads none of the legal values, so an incomplete legal setting never takes the front page down.
Help's invitation link adds only a fixed subject, encoded with `encodeURIComponent`, to the validated address.

## Consequences

An owner who has not filled every value gets an error page on `/privacy` and `/terms`, by design, while `/` stays up.
Open sign-up needs the same seven values to be valid, so a stack that accepts strangers always has working legal pages.
A new owner-set value goes through the same cleaning and is rendered as text.
A change to either rule needs the fixture changed too, and then fails the other side's test until it matches.

## Code

- `apps/web/lib/contact.ts`: `contactEmail`
- `apps/web/lib/legal.ts`: `legalValues`, `legalText`, `legalDate`
- `apps/api/internal/config/config.go`: `Load`, `legalValueNames`
- `apps/api/internal/config/testdata/legal-values.json`
- `apps/api/internal/config/config_test.go`: `TestLegalValuesMatchTheWebFixture`
- `apps/web/test/legal.test.ts`
- `apps/web/features/legal/privacy-text.tsx`: `PrivacyText`
- `apps/web/features/legal/terms-text.tsx`: `TermsText`
- `apps/web/features/help/help-text.tsx`: `HelpText`
