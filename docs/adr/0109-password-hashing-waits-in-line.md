# 0109. Password hashing runs one at a time, and each caller waits in turn

Status: Accepted.
Recorded: 2027-01-01.
Related: [0003](0003-session-start-rechecks-credentials.md), [0005](0005-sign-in-lockout.md), [0016](0016-request-resource-bounds.md).

## Context

Every Argon2id hash or check uses 64 MiB, and nothing limited how many ran at once.
Thirty-two sign-ins at once took 2 GB, and 16 at once got the API killed in 5 of 5 runs in a container with 1 GB and two processors.
The production server has 2 GB for everything.
While 16 hashes ran on two processors, an ordinary signed-in request took 338 ms instead of 1.4 ms.
The rate limits count attempts over 15 minutes, so they do not stop many at the same moment.
A queue alone moves the harm: one address may spend 50 sign-ins, 20 link checks and 10 sign-ups at once, and in one shared line those would all stand in front of everybody else.

## Decision

`hashQueue` lets `maxConcurrentHashes` (1) hash run at a time across the server, and every path that hashes or checks a password goes through it, the dummy check for an unknown email included.
A caller first waits for its own turn, one request at a time, and only then for the place to hash.
The caller is the client address on public routes, counted as the rate limits count it, and the account on signed-in routes.
One caller therefore holds at most one place in the shared line, however many requests it sends.
Both waits share one limit, `hashWait` (10 s); after it the answer is 503 `busy`, and a request whose client left gives up its place.
The limit is 1 because it was measured against 2 and 4 on a machine with four processors.
At 32 sign-ins the API peaks at 146 MB with 1, 274 MB with 2 and 584 MB with 4; ordinary requests during a burst take 1.4 ms, 34 ms and 71 ms on two processors.
Two at a time shortens the median wait at 32 from 3.0 s to 2.3 s, which is not worth slowing everybody who is already signed in.
The wait starts after the rate limits, the bot check and the account lookup, so a refused attempt still counts and no waiting request holds a database connection.
A known, an unknown and an unverified email wait at the same point and get the same refusal, so a full line says nothing about an account.
The hash, its parameters and the stored form are unchanged (`password.go`).

## Consequences

People behind one address sign in one after another, which adds one hash, about a fifth of a second on the measured machine, per person ahead.
Somebody with many addresses can still fill the line: about as many addresses as the server hashes in 10 s, 50 to 60 as measured, must each keep a request waiting, and others then get 503.
Before, the same requests were not refused, but they took the memory of the whole server.
A sign-in that upgrades a version 0 account and a password or email change hash twice and wait for each.
`hashWait` also lengthens the gap between reading a password hash and storing a session, which ADR 0003 already covers; an account change reads the hash before the wait too, and could already be overtaken by a password change during a burst.
A new path that hashes or checks a password calls `hashQueued`, `verifyQueued` or `dummyQueued`, and joins `TestEveryPasswordRouteQueues`.

## Code

- `apps/api/internal/auth/hash_queue.go`: `hashQueue`, `maxConcurrentHashes`, `hashWait`, `Service.hashQueued`, `Service.verifyQueued`, `Service.dummyQueued`
- `apps/api/internal/auth/routes.go`: `Service.signIn`, `Service.checkLogin`, `Service.internalError`
- `apps/api/internal/httpapi/handler.go`: `writeStorageError`
- `apps/api/internal/auth/hash_queue_test.go`
