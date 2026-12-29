# Send real email from a local stack

Use this guide to receive Nowment's account mail in a real inbox while you develop.
By default a local stack delivers nothing, and Mailpit keeps every message at <http://127.0.0.1:8025/>.
You need an email provider that offers SMTP with STARTTLS, and a sender address the provider has authorized on its verified domain.

## Steps

1. Open the ignored `deploy/.env` file, or copy `deploy/.env.example` to it first.
2. Fill in the five required values from your provider: `SMTP_HOST`, `SMTP_PORT` (the STARTTLS port), `SMTP_FROM` (the authorized sender address), `SMTP_USERNAME` and `SMTP_PASSWORD` (the password or API key).
   Implicit TLS on port 465 is not supported.
   Keep the credential in `deploy/.env`, never in `deploy/.env.example` or Git.
   - **Resend:** `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=587`, `SMTP_USERNAME=resend` and `SMTP_PASSWORD=<API key>`.
   - **Postmark:** `SMTP_HOST=smtp.postmarkapp.com`, `SMTP_PORT=587`, and the Server API token as both `SMTP_USERNAME` and `SMTP_PASSWORD`.
3. Optionally, set `SMTP_FROM_NAME`, the sender name inboxes show, at most 64 characters (`Nowment` in `deploy/.env.example`).
4. Keep `NOWMENT_ORIGIN=http://127.0.0.1:4318`, then restart Nowment with `start.cmd`, or `npm start` if npm is installed, so the API receives the new settings.
   Docker Desktop must be running.
5. For an account that is still unverified, sign in with its email and password, then select **Resend verification email** when the message appears.
6. Check the real inbox and the spam folder.

## If nothing arrives

The resend form gives the same success answer even when delivery fails.
Check the API logs with `docker compose -p daybook-self -f deploy/compose.yaml -f deploy/compose.self.yaml logs api --tail 100`, then the provider's delivery logs.

## Where the link opens

The verification link still opens the local app.
`127.0.0.1` is the device that opens the link, so open it on the computer that runs Nowment.
Access from other devices needs a reachable HTTPS origin and a deployment; changing SMTP alone does not expose the app.
For how Nowment writes and sends its mail, read [Account email](../reference/account-email.md).
