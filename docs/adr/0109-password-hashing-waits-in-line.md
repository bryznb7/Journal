# 0109. Password hashing runs at most two at a time, and callers take turns

Status: Accepted.
Recorded: 2027-01-01.
Related: [0003](0003-session-start-rechecks-credentials.md), [0005](0005-sign-in-lockout.md), [0016](0016-request-resource-bounds.md).

## Context

Every Argon2id hash or check uses 64 MiB, and nothing limited how many ran at once.
Thirty-two sign-ins at once took 2 GB, and 16 at once got the API killed in 5 of 5 runs in a container with 1 GB and two processors.
The production server has 2 GB for everything.
The rate limits count attempts over 15 minutes, so they do not stop many at the same moment.
A queue alone moves the harm: one address may spend 50 sign-ins, 20 link checks and 10 sign-ups at once, and in one shared line those would all stand in front of everybody else.

## Decision

`hashQueue` lets at most `maxConcurrentHashes` (2) hashes run at once across the server, and leaves one processor free for everything else: one hash on one or two processors, two from three up (`hashPlaces`).
Every path that hashes or checks a password goes through it, the dummy check for an unknown email included.
A free place goes to whoever asks.
When none is free, callers take turns: each place that frees goes to the next caller in the line, and a caller with more requests waiting goes to the back of it.
The caller is the client address on public routes, counted as the rate limits count it, and the account on signed-in routes.
So a sender of many requests delays another caller by at most two hashes, while people who share an address, or a proxy that passes no address, still use every place.
The rule was measured with 32 sign-ins at once against an unlimited API, which peaks at 2,067 MB.
One place peaks at 145 MB, two at 273 MB and three at 401 MB.
On two processors one place still finishes the last sign-in sooner than no limit, and an ordinary request during a burst takes about 2 ms; a second place would shorten the last sign-in by a third but make that request take about 30 ms, and another person's sign-in during a flood slower.
On four processors two places finish the last sign-in in about half the time of no limit, and a third place gains nothing.
A request waits up to `hashWait` (45 s), then gets 503 `busy`; a request whose client left gives up its place.
The proxy and the web app set no limit on these requests, and some browsers give up on a silent request after about 60 s, so the wait ends before that.
A password or email change, and a sign-in that upgrades a version 0 account, check the old secret and hash the new one in one place, so they wait once.
An account change reads the stored hash after its wait, so a password that was replaced meanwhile no longer works; a sign-in is rechecked when its session is stored (ADR 0003).
The wait starts after the rate limits, the bot check and the sign-in's account lookup, so a refused attempt still counts, and no waiting request holds a database connection.
A known, an unknown and an unverified email wait at the same point and get the same refusal, so a full line says nothing about an account.
The hash, its parameters and the stored form are unchanged (`password.go`).

## Consequences

Somebody with many addresses can still fill the line: more addresses than the server hashes in 45 s, 180 in the slowest run measured with one place, must each keep a request waiting, and others then get 503.
That many used to need more than 11 GB at once, so on the 2 GB server the line refuses nobody who could have been answered before.
An email change hashes the new secret before it finds that the address is in use.
A new path that hashes or checks a password calls `hashQueued`, `checkQueued` or `dummyQueued`, and joins `TestEveryPasswordRouteQueues`.

## Code

- `apps/api/internal/auth/hash_queue.go`: `hashQueue`, `maxConcurrentHashes`, `hashWait`, `Service.hashQueued`, `Service.checkQueued`, `Service.dummyQueued`
- `apps/api/internal/auth/routes.go`: `Service.signIn`, `Service.checkLogin`, `Service.internalError`
- `apps/api/internal/auth/account.go`: `Service.checkCurrentPassword`, `Service.changePassword`, `Service.changeEmail`
- `apps/api/internal/httpapi/handler.go`: `writeStorageError`
- `apps/api/internal/auth/hash_queue_test.go`
