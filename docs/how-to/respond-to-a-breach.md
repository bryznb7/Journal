# Respond to a breach

If you suspect personal data has leaked, in this order:

1. Contain: take the stack down (`dc down`, never `-v`), and rotate the `deploy/.env` secrets, the sessions and the ping URLs (see [Rotation](rotate-secrets.md)).
2. Assess: use the backups and the `db-counts.sql` totals to see what was reachable and how many accounts it covers.
3. Tell affected users once the facts are known (Taiwan's Personal Data Protection Act), and the data protection authority within 72 hours where GDPR applies.
4. Record what happened, what you did and when.

`dc` is the production Compose command; see [The `dc` command](launch-the-production-server.md#the-dc-command).
The owner and the lawyer review this plan.
`/sdlc incident` guides you through it as part of the incident path: you carry out every step on the server, and it tracks the order and deadlines, drafts the record and the email to users, and writes the postmortem.
