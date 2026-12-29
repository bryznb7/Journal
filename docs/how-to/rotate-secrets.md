# Rotate secrets

Use this page to replace a production secret or end every session, after a leak or a suspected one, or when a credential expires.
`dc` is the production Compose command; see [The `dc` command](launch-the-production-server.md#the-dc-command).

- **SMTP:** edit `.env`, then `dc up -d api`.
- **DB password:** run `dc exec db psql -U daybook -d daybook` and, inside it, `\password daybook`; edit `.env`, then `dc up -d`.
  This recreates db, migrate and api, and keeps the volume.
- **Turnstile:** create a new secret in Cloudflare, edit `.env`, then `dc up -d api web`.
- **VAPID:** generate new keys and run `DELETE FROM push_subscriptions`.
  Everyone then saves their reminder again.
- **Sessions:** `DELETE FROM sessions`.
- **Registry token:** on GitHub, create a new personal access token (classic) with only `read:packages`, run `docker login ghcr.io -u <GitHub user> --password-stdin` again with it, replace the copy in your password manager, then revoke the old token.
- **Ping URLs:** `NOWMENT_BACKUP_PING_URL` and `NOWMENT_ALERT_PING_URL` are secrets in `~/.daybook-backup.env`: anyone holding one can send a green ping.
  Regenerate the check URL in Healthchecks and edit that file.
