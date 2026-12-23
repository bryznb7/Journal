# Security policy

## Reporting a vulnerability

Report a vulnerability in Nowment by email, privately.
Send it to the `Contact` address in `https://<host>/.well-known/security.txt`, where `<host>` is the address of the Nowment site.
The same address is on the site's `/help` page.
If `security.txt` answers 404, the site has no contact set, so tell the person who gave you access to the site, privately.

In your report, include:

- What the vulnerability is and what an attacker could do with it.
- The steps to reproduce it.
- The page or API route that's affected.
- Your browser or device, and the date and time you saw it.

Test only with accounts that you created yourself.
Don't access, change or delete other people's accounts or data.
Don't include journal text, email addresses, passwords or tokens that belong to anyone else in your report.

## What to expect

You get a first reply within 7 days.
After that, you get a fix or a plan for one.
If you want credit for the report, you get it.

## Supported versions

Only the deployed release is supported.
Security fixes ship as a new patch release, and older releases get no fixes.

## Scope

In scope:

- The web app.
- The API.
- The Android app, which opens the live site.

Out of scope:

- Denial of service.
- A missing `Content-Security-Policy` header, which `node scripts/ops-check.mjs` already reports.

## Data breaches

If personal data might have leaked, the operator follows the [breach plan](docs/how-to/respond-to-a-breach.md).
