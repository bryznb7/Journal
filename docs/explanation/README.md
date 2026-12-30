# Explanation

Each page here explains why a part of Nowment is the way it is.
The decisions themselves are in the [architecture decision records](../adr/README.md).

- [What Nowment is, and why some names say daybook](what-nowment-is.md): what people do with it, what the server can read, and which old names it still accepts.
- [Why Nowment is built this way](architecture.md): the parts, the outside services and the end-to-end encryption boundary, in two C4 diagrams.
- [Why sign-in works this way](sign-in-and-journal-keys.md): the auth secret, the journal key, resets, two-factor codes and passkeys.
- [Writing without a connection](offline-writing-and-drafts.md): why drafts come first, and why some failed saves are not retried.
- [Why a stale session looks signed in](stale-sessions.md): why the landing page trusts a cookie that can be wrong.
- [Why the stack and proxy are arranged this way](stack-and-proxy.md): one door, whose address counts, and why the server never builds.
- [How a change travels](development-lifecycle.md): why every change goes through `/sdlc`, and where the owner decides.
- [How releases stay compatible](compatible-releases.md): why old tabs keep working after a deploy, and why schema changes come in two steps.
