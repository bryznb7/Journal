# 0081. The product name is display text; internal and encryption identifiers keep their old names

Status: Superseded by [0098](0098-internal-names-are-nowment.md), except for the encryption labels, which keep their names.
Recorded: 2026-12-16.
Related: [0076](0076-end-to-end-encryption.md), [0077](0077-photos-and-audio.md), [0078](0078-places.md), [0071](0071-passkeys.md).
Spec: `docs/superpowers/specs/2026-12-16-nowment-rename-design.md`.

## Context

The product has been renamed twice: Daybook became Dearo, and on 2026-12-16 Dearo became Nowment, because `dearo.app` belonged to someone else and Dearo was one letter from an established journal app.
Each old name is still built into identifiers that existing data and devices depend on.
The `daybook_session` cookie, the `daybook:*` storage keys and the `daybook-` cache prefix are one kind.
The encryption labels are a second kind: the salt prefix `dearo-kdf-v1`, the HKDF infos `dearo-auth-v1`, `dearo-wrap-v1` and `dearo-recovery-v1`, and the associated data `dearo/e1/...`.
A find-and-replace of the product name would reach them.

## Decision

The product name appears only in display text: page copy, titles, the manifest, the offline page, notifications, mail, error messages, the TOTP issuer, the passkey display name and download file names.
Every identifier that already exists keeps the name it was created with.
The encryption labels in `apps/web/lib/crypto.ts` and `scripts/e2e-account.mjs` stay `dearo-...` and `dearo/e1/...` byte for byte, and `apps/web/test/crypto-labels.test.ts` pins them.
Restore and import recognize a backup by its content, so an old `dearo-<date>.json` keeps working after the download name became `nowment-<date>.json`.

## Consequences

A rename is a text change that signs nobody out and leaves every journal readable.
Source code shows three names: `daybook` in infrastructure and storage keys, `dearo` in encryption labels, and Nowment in what people see; a reader has to know that only the last one is the product name.
Changing a label on purpose would need a versioned key migration (`-v2` labels and re-encryption in the browser), not a rename.
Authenticator apps keep the issuer they stored, so existing two-factor entries still read "Dearo" until a person sets two-factor up again; their codes keep working.
