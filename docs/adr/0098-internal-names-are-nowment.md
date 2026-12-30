# 0098. Internal names are Nowment; old names are accepted for 90 days; encryption labels stay dearo

Status: Accepted.
Recorded: 2026-12-29.
Amended: 2026-12-30, signing out in a tab from before the update also deletes the drafts that have already moved; the last ticket of #177 adds the check that keeps old names out.
Related: [0081](0081-product-name-is-display-text.md), [0076](0076-end-to-end-encryption.md), [0084](0084-releases-are-semver-images-deployed-by-digest.md), [0099](0099-the-pc-stack-moves-by-restoring-its-own-backup.md).
Issue: [#177](https://github.com/bryznb7/Journal/issues/177).

## Context

ADR 0081 kept every existing identifier, so the code shows three names: `daybook`, `dearo` and Nowment.
The owner asked for one product name everywhere.
A plain find-and-replace would sign people out, drop unsent drafts, refuse writes from open tabs and start stacks on empty storage.

## Decision

Every `daybook` identifier takes the matching `nowment` name, and what a running client, a device or a settings file may still hold under an old name is accepted for a transition window of 90 days after the production deploy.

- **Session cookie.**
  The api reads `nowment_session` first and `daybook_session` second.
  A request that carries only the old cookie gets the new one and loses the old one, so nobody signs in again.
- **Browser storage.**
  On first load the web app moves the `daybook:*` keys and the `daybook-keys` database to their new names.
  It never overwrites a value already stored under the new name, and deletes an old one only after the new one is written.
  The service worker deletes outdated caches under both prefixes.
  Signing out in a tab from before the update clears only the old names, so the next page to load clears that account's drafts, key and journal copy under the new names as well.
  That tab cannot warn about a draft that has already moved; the alternative was to leave readable drafts on a signed-out device.
- **Request headers.**
  The web sends only `X-Nowment-Contract` and `X-Nowment-Time-Zone`; the api accepts both names and prefers the new one.
- **Settings.**
  Compose and the scripts read `NOWMENT_*` first and `DAYBOOK_*` second, and a blank new value counts as not set.
  The containers get only the new names, so the api and the web app never read an old one.
- **Database setting.**
  A new migration makes `count_storage_bytes()` accept `nowment.recount_storage` and `daybook.recount_storage`, because the previous api version can run on the newer schema and would otherwise count storage twice during a restore.
  Migrations already applied are not edited, so they keep the old name.
- **Images.**
  They are published as `nowment-api` and `nowment-web`; the check against the previous release still reads the image names and keys that release was published with.
- **One end for all of it.**
  A follow-up issue removes every fallback together, no sooner than 90 days after the deploy.
  Sessions last 30 days, but a device that was offline for weeks can still hold an unsent draft.

Three things keep their names:

- **The encryption labels** in `apps/web/lib/crypto.ts` and `scripts/e2e-account.mjs` stay `dearo-...` and `dearo/e1/...` byte for byte, because changing one makes every journal unreadable.
  This part of ADR 0081 still holds, and `apps/web/test/crypto-labels.test.ts` pins it.
- **The GitHub repository**, `Journal`.
- **Records of the past:** the bodies of accepted ADRs, `CHANGELOG.md` and `docs/superpowers/`.

Each name changes in the ticket of #177 that carries it; until that ticket merges, the code still uses the old one.

`test/old-names.test.js` keeps old names out: `test/old-names.json` lists each place that may still say `daybook` or `dearo`, the names it may say, the reason, and whether it ends with the transition window.
Records of the past, the list and its test may use any form of a name, and every other place only the exact names listed for it.
A name outside the list fails, and so does an entry that matches nothing, so the follow-up issue finds its work in the entries marked `endsWithWindow`.
The list also keeps the few other places that said `dearo` before #177, such as the import of old backup files, a placeholder URL and hosts in tests: renaming them gains nothing, and `dearo` may appear nowhere new.

## Consequences

The source shows one product name, and `dearo` only in encryption labels.
The new names are added next to the old ones, so the public API does not break and the release is a MINOR one.
Going back to v1.0.3 signs people out, because it reads only the old cookie; setting both cookies was rejected as more code for one sign-in.
A browser that goes back to v1.0.3 finds nothing under the old storage names, because the new version has moved them: it asks to unlock the journal again and shows no unsent drafts, so drafts are saved before a rollback.
A device that stays offline past the window loses the drafts it holds under the old names.
