# 0121. A page on a list is rendered once per web container, from a request that holds nothing of a visitor

Status: Accepted.
Recorded: 2027-01-02.
Related: [0029](0029-runtime-settings-per-request.md), [0030](0030-page-csp-proxy.md), [0039](0039-appearance-before-first-paint.md), [0073](0073-instant-shell-and-settled-regions.md), [0074](0074-signed-in-route-params-404-in-proxy.md).

## Context

Pages hold no one's data: the server renders a frame, and the browser fetches the journal after the session check (ADR 0073).
They were still rendered on every request, only because `proxy.ts` mints a nonce for each one (ADR 0030).
One render costs about 8 ms of CPU and Node renders on one thread, so a one-CPU server gave about 120 pages a second, and a crowd on the landing page waited a second or more.
Keeping answers in front of a journal has one failure that matters: a page rendered for one person shown to another.

## Decision

`renderOnce` in `apps/web/server/rendered-once.ts` stands in front of Next's request handler and keeps the answers of the pages in `RENDERED_ONCE` and `RENDERED_ONCE_PARAMS`.

**No visitor's data can reach a kept answer.**
The answer to keep is never the answer to a visitor.
The handler reduces the request to a key: the path, whether a session cookie is there, and the router payload asked for.
It then asks Next for the page on the container's own loopback, with a request built from that key alone: a fixed `nowment_session=1` when signed in, the payload's headers, and no other cookie, header, address or query.
A page that later reads a cookie, a header or the query would show everyone the same neutral version, which is a bug a test finds, and never somebody's data.

**The list and the key are closed.**
A path must equal an entry, or be a day or year its page accepts, byte for byte.
The payload headers must have one of the values Next's router sends, and the words in a router state must be names of this app's routes or parts of the path.
Anything else goes to Next untouched: another path, a query, another method than `GET`, a conditional or range request, a request without plain gzip, and an unknown `next-` or `x-next` header.
`/print` is left out because its title and days come from the query.
`/thoughts/{id}` is left out because an id belongs to one account, so keeping it helps nobody else, and the answer time would tell a stranger that somebody had opened it.

**The policy is no weaker.**
In the kept policy the nonce gives way to the SHA-256 hashes of the inline scripts that carry that render's nonce, which are exactly the scripts the nonce allowed.
A page is not kept when any script lacks the nonce, has a form the strict pattern does not know, or loads from outside `/_next/static/`.
The only part of an address that reaches an inline script is the path in Next's own payload, and a kept path is either fixed text or digits and hyphens.

**Any doubt is today's behaviour.**
Only a 200 that is `no-store`, sets no cookie, varies by nothing outside the key, has the expected type and is at most 512 kB is kept.
Everything else, and every failure, goes to Next for that visitor, with a nonce; the page is tried again after a minute.
Requests for a page that is being rendered share that render for at most 3 seconds and then go to Next, and a render is given up after 10.

**Day, memory and settings.**
The layout passes the server's date and the footer its year, so a new server day starts with nothing kept, and a render that crosses midnight is not kept.
Copies hold only the gzip form.
The fixed pages have a store of 8 MB, which their finite list cannot fill, and days, years and router states have another 8 MB, which drops the entry unused for longest, so a flood of addresses cannot push out the fixed pages.
At most 16 renders of fixed pages and 4 of the others run at once for keeping, and requests past that go to Next, because under a flood a visitor who waited for such a render would queue twice.
Copies live in the process, so a restart, which a changed setting needs anyway (ADR 0029), starts afresh.

**It is put in front of Next by the image's start command.**
`node --import ./server/start.ts server.js` loads `server/start.ts` first, which wraps the request handler of the first server made with Node's `http.createServer` and then restores that function.
This uses only Node's public functions, and a request that is not kept reaches the same Next handler with the same request object.
If Next stops making its server that way, nothing is kept and the pages work as before.

These were weighed and left:

- Keeping the answer inside `proxy.ts`, which Next documents, costs 1.6 ms of CPU a page, because Next's own routing and proxy layers run first: 5 to 8 times instead of over 100.
- A custom server with `next()` is documented, but does not fit the `standalone` output, and would replace the start file Next generates.
- Pages built ahead, with the hashes written into Next's `.meta` files, depend on a private format, and the settings are not known when the image is built.
- A cache in Caddy would need a policy without a nonce from Next first, and a second place to agree on each release.

## Consequences

One person alone gains only milliseconds: this is room for more people on the same server, and for a crowd on the landing page.
A new page fails `apps/web/test/rendered-once.test.ts` until it is listed or given a reason, and so does a new file that reads the request while rendering.
`apps/web/e2e/rendered-once.spec.ts` compares every kept answer with one rendered for a visitor with other cookies and headers, and fails when a page starts to depend on them.
A page that changes while the container runs for another reason than the day, such as the hour or a file, must not be listed.
A kept day answers faster than one nobody opened since midnight, which tells a stranger that somebody on this server opened that date, and nothing about who.
A page that reads which session cookie is there, and not just whether, must not be listed.
The browser's `_rsc` parameter is checked for its form only, so a wrong one gets the payload at once instead of Next's redirect to the right one; that redirect protects shared caches, and these answers are `no-store`.
The page markup still shows the nonce of the render it came from, which no policy allows.
An inline script of a kept page runs again wherever its exact text appears in that page, where a nonce would have stopped a copy.
The health check of the web container sends no `Accept-Encoding`, so it still renders a page.
An `ops-check.mjs` from before this change reports `no-nonce` for the landing page, so the check is run from the checkout of the release.
The first request for each page, and the first after midnight, waits for one render as before.

## Code

- `apps/web/server/rendered-once.ts`: `RENDERED_ONCE`, `RENDERED_ONCE_PARAMS`, `renderOnce`, `keyOf`, `keptAnswer`, `keptPolicy`, `createStore`
- `apps/web/server/start.ts`
- `apps/web/Dockerfile`: `CMD`
- `scripts/ops-check.mjs`: `pageCspStatus`
- `apps/web/test/rendered-once.test.ts`, `apps/web/e2e/rendered-once.spec.ts`, `apps/web/e2e/public-pages.spec.ts`
