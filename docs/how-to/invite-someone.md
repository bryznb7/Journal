# Invite someone

Use this page to let one more person sign up while sign-up is invite-only.
`dc` is the production Compose command; see [The `dc` command](launch-the-production-server.md#the-dc-command).

1. Add the email to `.env`, then `dc up -d api` (a few seconds of API restart).
2. Send the invitee the `https://<host>` URL and the exact address that was listed.
   Matching is exact after lower-casing, so an alias or another address gets `signup_closed`.
   Ask them to register right away, and never to click a verification mail they did not trigger.
3. If the mail does not arrive, or the verify page says the password doesn't match the one chosen at sign-up, they sign up again with the same address and their own password.
   That replaces any earlier unverified sign-up for the address, including one someone else made, voids its older links and sends a new one; no database step is needed.
   If sign-up says "This email already has an account", the address is already verified: they sign in, or use Forgot password.
4. The same applies to the [AC-18](launch-the-production-server.md#gono-go-gates) throwaway mailbox.
