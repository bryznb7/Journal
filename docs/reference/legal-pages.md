# Legal pages

Use this page to look up how the Privacy Policy and the Terms of Service are built, which owner values they need, and which facts they state.

## Rendering

- `/privacy`, `/terms` and `/help` (`app/privacy/page.tsx`, `app/terms/page.tsx`, `app/help/page.tsx`) are server components that call `await connection()` so the owner settings are read per request, and render `PrivacyText`, `TermsText` and `HelpText` (`features/legal/privacy-text.tsx`, `features/legal/terms-text.tsx`, `features/help/help-text.tsx`) on the `LegalPage` frame (`features/legal/legal-page.tsx`: h1, a lede (the optional `lede` prop, else "Effective `<date>`" when given), the sections, and a contact section unless `email` is omitted, as on Help).
- The product name comes from `PRODUCT_NAME` and `lib/contact.ts` validates `DAYBOOK_CONTACT_EMAIL`.

## Owner values

- The owner's legal facts come from seven variables passed to `web` and `api` by `deploy/compose.yaml`: `DAYBOOK_LEGAL_OPERATOR`, `DAYBOOK_LEGAL_REGION`, `DAYBOOK_LEGAL_HOST`, `DAYBOOK_LEGAL_BACKUP_PROVIDER`, `DAYBOOK_LEGAL_EMAIL_PROVIDER`, `DAYBOOK_LEGAL_GOVERNING_LAW` and `DAYBOOK_LEGAL_EFFECTIVE_DATE` (`YYYY-MM-DD`, a real day).
- `legalText` in `lib/legal.ts` trims Unicode white space from a value, as Go's `strings.TrimSpace` does, and treats it as unset when it is empty, over 120 code points, or holds a control character, `<` or `>`; `legalDate` also needs a real `YYYY-MM-DD` day.
- The legal pages are final, with no draft state: `legalValues(env)` throws, naming each unset variable, when any of the seven is unset, so `/privacy` and `/terms` answer 500 instead of showing a placeholder.
- The landing page reads none of them.
- Values render only as React text.
- A value that does not apply must be explicit text, never blank.

## What the texts state

- The privacy text lists photos and audio among what is collected (with captions and file names, encrypted, re-saved in the browser without location and camera details, up to 1 GiB per account) and names what the server sees of them (how many, whether each is a photo or a recording, their sizes, when they were added and the day or thought they belong to), and the landing page's "End-to-end encrypted" point names places, photos and audio; `landing.test.ts` pins both texts.
- The privacy text also lists the place of a day or a thought (a typed name, a position the browser gives once on "Use my location", or both, encrypted, the position kept to about 11 m), says Nowment never follows the location and loads no map, and says that "Open in OpenStreetMap" opens openstreetmap.org in a new tab only when chosen, which then sees the position; its end-to-end encryption paragraph names places among what the browser encrypts.
- The privacy text states the backup retention in code terms (about 8 days local, because `find -mtime +7` matches files at least 8 whole days old, and longer while the off-server copy fails; 14 daily and 8 weekly restic snapshots, then about 30 days more at the provider, for a synced folder's recycle bin), so a `DAYBOOK_BACKUP_KEEP_DAYS` other than 7 makes it and `/delete-account` wrong.
- `AGE_RULE` in `lib/brand.ts` is the one age sentence the sign-up checkbox and the legal text share.
- The Privacy Policy has thirteen numbered sections (who runs Nowment, what is collected, why, end-to-end encryption, where it is stored, who else sees it, how long it is kept, cookies and local storage, security, your rights, your choices, age, changes) and the Terms of Service thirteen (agreement, age, account, encryption and the recovery key, content, acceptable use, availability, ending the account, no warranty, app stores, governing law, changes, general); update them whenever data handling changes.
