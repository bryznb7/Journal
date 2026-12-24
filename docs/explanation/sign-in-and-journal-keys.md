# Why sign-in works this way

Signing in to Nowment does two jobs.
It proves to the server who the writer is, and it unlocks the journal in the browser.
The server must be able to do the first without learning anything that helps with the second.
That split explains most of what looks unusual about passwords, resets, two-factor codes and passkeys.

For the exact routes, values and errors, read [Sign-in and sessions](../reference/sign-in-and-sessions.md), [Journal keys and password resets](../reference/journal-keys-and-password-resets.md), [Two-factor sign-in](../reference/two-factor-sign-in.md) and [Passkeys](../reference/passkeys.md).

## The password stays in the browser

The browser turns the password into two separate secrets.
One, the auth secret, goes to the server in place of the password; the other unwraps the journal key and never leaves the browser ([ADR 0076](../adr/0076-end-to-end-encryption.md)).
A server that keeps a hash of the auth secret can check a sign-in, but the secret does not give it the key that opens the journal.
The email address is part of how the auth secret is made, which is why an email change has to carry a new secret with it.

## Two ways into one journal key

The journal has one key, and the server stores it wrapped twice: once for the password and once for the recovery key.
The server cannot unwrap either, so every change of password or email sends the journal key wrapped again by the browser.
This is also why a forgotten password is a choice and not a formality.
With the recovery key, the browser can open the journal key and wrap it for the new password.
Without it, nobody can, so the only other way forward is to erase the journal and start again.

## Why a credential change ends sessions

A person who changes or resets a password often does it because someone else may know the old one.
Leaving the old sessions alive would leave that person signed in, so a password change or reset ends every session ([ADR 0004](../adr/0004-credential-change-revokes.md)).
A sign-in that was already under way at that moment must not slip through either, so a session is stored only while the credentials it checked are still the current ones ([ADR 0003](../adr/0003-session-start-rechecks-credentials.md)).

## Two-factor codes and passkeys

The two-factor secret is stored as it is, because an application key would sit on the same server.
A password reset leaves two-factor sign-in on, so an email inbox alone does not get past it.
A passkey sign-in does not ask for the two-factor code, because a user-verified passkey is already something the person has and something they are or know.
Password changes and resets remove passkeys, unlike two-factor sign-in, which they keep; an email change keeps them, and per-account backups never include them.
A passkey signs the writer in but does not carry the password, so a device that has never held the journal key still asks for the password or the recovery key to unlock the journal.
