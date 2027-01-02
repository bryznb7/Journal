# Writing without a connection

A journal is written on trains, in bed and in places with bad reception, so losing words to a dropped connection would be the worst thing Nowment could do.
Two rules follow from that.
What the writer typed stays on the device until the server has it, and the page never claims that something is saved when it is not.

For the exact states and storage keys, read [Autosave and version history](../reference/autosave-and-version-history.md) and [Installed app and service worker](../reference/installed-app.md).

## Drafts come first

Every keystroke goes to a draft on the device, and the save to the server follows ([ADR 0034](../adr/0034-autosave-drafts.md)).
When the server cannot be reached, the draft waits and the save is tried again by itself.
Before each retry the app checks that the same account is still signed in, because a draft must never be saved into someone else's journal.
Drafts are plain text on the device, which is why signing out removes them and asks first when some are left.

## Why some failures do not retry

Retrying helps only when nothing about the request was wrong.
A full account or an outdated tab would get the same refusal again, so the app says what is wrong and keeps the draft.
A new thought is the delicate case: if its first save was sent and no answer came back, a second try could create it twice ([ADR 0035](../adr/0035-new-thought-post-retry.md)).
The app therefore repeats that save by itself only when it knows that nothing was created.

## Two devices, one day

Two devices can hold the same day open, and neither knows about the other.
Nowment lets the later save win and keeps the replaced text as a version, so neither text is lost ([ADR 0021](../adr/0021-journal-version-history.md)).
A draft that was started from an older text is different, since saving it would undo newer writing, so the page asks.

A thought can also be deleted on one device while another still holds changes to it.
Those changes have no thought left to be saved into, so the page shows them and lets the writer save them as a new thought, copy them or discard them ([ADR 0102](../adr/0102-unsent-changes-outlive-a-deleted-thought.md)).

## Starting with no connection at all

The journal's pages come from the server, so they cannot open offline.
The service worker keeps one small page for that moment, where today's entry can still be written ([ADR 0036](../adr/0036-offline-page.md)).
A connection that is there but carries nothing is worse than none, because the browser waits for minutes instead of failing.
So the worker waits only 4 seconds for a page of the app before it shows the small page, and lets a late answer open the app after all, unless the writer has begun.
It writes the same kind of draft as the editor, and the editor picks it up when the connection is back.
