# Publish on Google Play

Use this page to publish Nowment on Google Play, or to update its store listing and Data safety answers.
Stage 2 of the launch roadmap ships Nowment on Google Play as a Trusted Web Activity: the Android app opens the live HTTPS site full screen.
Every step here is the owner's (accounts, keys, store forms); the repository provides the pieces below.

## What the repository provides

- `/.well-known/assetlinks.json`, answered by the web app from `DAYBOOK_ANDROID_PACKAGE` and `DAYBOOK_ANDROID_CERT_SHA256` in `deploy/.env` (404 until both are valid).
  Android shows a browser bar in the app until this file names the app's signing key.
- `/delete-account`, the public account deletion page Play asks for: the steps, what is deleted, what backups and logs keep and for how long, and the contact address for people who cannot sign in.
- Store images in `store/google-play/`: five 1080x1920 phone screenshots and the 1024x500 feature graphic, made from the production build with invented demo data.
  Regenerate them after a visible change with `npm --prefix apps/web run build`, then `node scripts/store-assets.mjs`.
- The manifest's name, icons (512 maskable), `start_url`, shortcuts and theme colours, which Bubblewrap reads.

## Steps

1. Create the Play developer account (an organization account if the operator's name should stay off the listing; see the roadmap's owner identity section).
   A new personal account must run a closed test with about 12 testers for 14 days before production.
2. Install Bubblewrap (`npm i -g @bubblewrap/cli`) and run `bubblewrap init --manifest https://<host>/manifest.webmanifest`.
   Choose the package id (for example `app.nowment.twa`), keep the generated signing key and its passwords in the password manager, then `bubblewrap build`.
3. Create the app in Play Console and upload the `.aab`.
   Opt in to Play App Signing.
4. Copy the **app signing key** SHA-256 fingerprint from the App signing page in Play Console into `DAYBOOK_ANDROID_CERT_SHA256` (add the upload key's fingerprint after a comma to test a sideloaded build), set `DAYBOOK_ANDROID_PACKAGE`, restart the web container, and check `curl https://<host>/.well-known/assetlinks.json`.
5. Store listing: title "Nowment: Private Journal", the images from `store/google-play/`, privacy policy `https://<host>/privacy`, and account deletion URL `https://<host>/delete-account`.
6. Data safety form, from what the code does: collected are the email address and name (account management), and the user's own journal content (app functionality), all required for the app to work, none shared with third parties for their own use, none used for ads or analytics; data is encrypted in transit (HTTPS), and the journal text, titles and notes are also end-to-end encrypted in the browser, so dates and word counts are the only journal data the server can read; users can request deletion (in the app and at `/delete-account`).
   Cloudflare Turnstile sees the IP address and browser signals on the sign-up, reset and resend forms; declare it as a security service if the form asks.
   The [personal data register](../reference/personal-data.md#known-differences) lists where these answers differ from what the code does.
7. Content rating questionnaire (no user-to-user content, no ads), target audience 13 and over, outside the Families program.
8. Create the demo account the reviewers will use (verified, two-factor sign-in off) and give its sign-in in App access.
9. Release to the closed test, then production.
