import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { API_CONTRACT, READ_WAIT_MS, checkAccount, createApiClient, createShellIdentity, readWithLimit } from "../lib/api";

type Failure = Error & { status: number; code: string };

test("API client returns successful JSON", async () => {
  const client = createApiClient({
    getUserId: () => "user_alice",
    onUnauthenticated: () => {},
    fetch: async () => Response.json({ ok: true })
  });
  assert.deepEqual(await client("/api/settings"), { ok: true });
});

test("API client extracts API error messages", async () => {
  const client = createApiClient({
    getUserId: () => "user_alice",
    onUnauthenticated: () => {},
    fetch: async () => Response.json({ error: { message: "No settings." } }, { status: 404 })
  });
  await assert.rejects(client("/api/settings"), /No settings\./);
});

test("API client returns null for 204", async () => {
  const client = createApiClient({
    getUserId: () => "user_alice",
    onUnauthenticated: () => {},
    fetch: async () => new Response(null, { status: 204 })
  });
  assert.equal(await client("/api/settings"), null);
});

test("API client invokes the unauthenticated callback for 401", async () => {
  let called = false;
  const client = createApiClient({
    getUserId: () => "user_alice",
    onUnauthenticated: () => { called = true; },
    fetch: async () => Response.json({ error: { message: "Sign in." } }, { status: 401 })
  });
  await assert.rejects(client("/api/settings"), /Sign in\./);
  assert.equal(called, true);
});

test("API responses cannot cross an identity change", async () => {
  let userId: string | null = "user_alice";
  let finish!: (response: Response) => void;
  const client = createApiClient({
    getUserId: () => userId,
    onUnauthenticated: () => {},
    fetch: () => new Promise((resolve) => { finish = resolve; })
  });
  const pending = client("/api/settings");
  userId = "user_bob";
  finish(Response.json({ appearanceMode: "system", accentColor: "green", birthDate: null }));
  await assert.rejects(pending, /account changed/i);
});

test("API responses cannot cross an identity change while reading JSON", async () => {
  let userId: string | null = "user_alice";
  let finishBody!: (body: object) => void;
  let bodyStarted!: () => void;
  const started = new Promise<void>((resolve) => { bodyStarted = resolve; });
  const client = createApiClient({
    getUserId: () => userId,
    onUnauthenticated: () => {},
    fetch: async () => ({
      ok: true,
      status: 200,
      json: () => {
        bodyStarted();
        return new Promise((resolve) => { finishBody = resolve; });
      }
    }) as Response
  });
  const pending = client("/api/settings");
  await started;
  userId = "user_bob";
  finishBody({ appearanceMode: "system", accentColor: "green", birthDate: null });
  await assert.rejects(pending, /account changed/i);
});

test("shell identity getter invalidates requests on switch and sign-out", async () => {
  for (const nextUserId of ["user_bob", null]) {
    const identity = createShellIdentity();
    let finish!: (response: Response) => void;
    assert.equal(identity.sync("user_alice"), true);
    const client = createApiClient({
      getUserId: identity.getUserId,
      onUnauthenticated: () => {},
      fetch: () => new Promise((resolve) => { finish = resolve; })
    });
    const pending = client("/api/settings");
    assert.equal(identity.sync(nextUserId), false);
    finish(Response.json({ appearanceMode: "system", accentColor: "green", birthDate: null }));
    await assert.rejects(pending, /account changed/i);
    assert.equal(identity.getUserId(), null);
    assert.equal(identity.getShellUserId(), "user_alice");
    assert.equal(identity.sync("user_alice"), false, "invalidated shells stay invalid until reload");
    await assert.rejects(client("/api/settings"), /signed out/i);
  }
});

test("API client attaches the HTTP status to errors", async () => {
  const make = (res: Response) => createApiClient({ getUserId: () => "u", onUnauthenticated: () => {}, fetch: async () => res });
  await assert.rejects(make(new Response("{}", { status: 503 }))("/x"), (e: Failure) => e.status === 503 && e instanceof Error && e.message === "Request failed.");
  await assert.rejects(
    make(Response.json({ error: { message: "No settings." } }, { status: 404 }))("/x"),
    (e: Failure) => e.status === 404 && e.message === "No settings."
  );
});

test("checkAccount accepts only the shell's user", async () => {
  const stub = (res: Response | Error) => (async (url: unknown, init?: RequestInit) => {
    assert.equal(url, "/api/auth/me");
    assert.equal(init?.cache, "no-store");
    if (res instanceof Error) throw res;
    return res;
  }) as typeof fetch;
  await checkAccount("7", stub(Response.json({ id: "7" })));
  const changed = /Your account changed\. Reload to continue\./;
  await assert.rejects(checkAccount("7", stub(Response.json({ id: "8" }))), changed);
  await assert.rejects(checkAccount("7", stub(new Response("{}", { status: 401 }))), changed);
  await assert.rejects(checkAccount("7", stub(new TypeError("Failed to fetch"))), TypeError);
  await assert.rejects(checkAccount("7", stub(new Response("{}", { status: 503 }))), (e: Failure) => e.status === 503);
});

test("AC-16 every call sends the contract and keeps caller headers", async () => {
  const seen: RequestInit[] = [];
  const client = createApiClient({
    getUserId: () => "u",
    onUnauthenticated: () => {},
    fetch: (async (_url: unknown, init?: RequestInit) => { seen.push(init ?? {}); return Response.json({}); }) as typeof fetch
  });
  await client("/x", { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" });
  await client("/y");
  assert.equal(API_CONTRACT, 1);
  const put = new Headers(seen[0].headers);
  assert.equal(put.get("X-Nowment-Contract"), "1");
  assert.equal(put.get("content-type"), "application/json");
  assert.equal(seen[0].method, "PUT");
  assert.equal(new Headers(seen[1].headers).get("X-Nowment-Contract"), "1");
  assert.equal(put.get("X-Nowment-Time-Zone"), Intl.DateTimeFormat().resolvedOptions().timeZone);
});

test("AC-16 errors carry status and code", async () => {
  const make = (res: Response, getUserId: () => string | null = () => "u") =>
    createApiClient({ getUserId, onUnauthenticated: () => {}, fetch: async () => res });
  await assert.rejects(make(Response.json({ error: { code: "x", message: "m" } }, { status: 400 }))("/x"),
    (e: Failure) => e.status === 400 && e.code === "x" && e.message === "m");
  await assert.rejects(make(new Response("<html>", { status: 500 }))("/x"),
    (e: Failure) => e.status === 500 && e.code === "");
  await assert.rejects(make(new Response("{}"), () => null)("/x"),
    (e: Failure) => e.status === 0 && typeof e.code === "string" && /signed out/i.test(e.message));
  let userId = "u";
  const changed = createApiClient({ getUserId: () => userId, onUnauthenticated: () => {}, fetch: async () => { userId = "v"; return Response.json({}); } });
  await assert.rejects(changed("/x"), (e: Failure) => e.status === 0 && typeof e.code === "string" && /account changed/i.test(e.message));
});

test("AC-16 426 client_outdated calls onOutdated once", async () => {
  let outdated = 0;
  const make = (code: string) => createApiClient({
    getUserId: () => "u",
    onUnauthenticated: () => {},
    onOutdated: () => { outdated++; },
    fetch: async () => Response.json({ error: { code, message: "m" } }, { status: 426 })
  });
  await assert.rejects(make("client_outdated")("/x"), (e: Failure) => e.code === "client_outdated" && e.status === 426);
  assert.equal(outdated, 1);
  await assert.rejects(make("other")("/x"), (e: Failure) => e.code === "other");
  assert.equal(outdated, 1);
});

function hangingFetch(seen: { signal?: AbortSignal | null; method?: string }[]): typeof fetch {
  return (_path, init) => {
    seen.push({ signal: init?.signal, method: init?.method });
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
  };
}

test("a read that gets no answer in READ_WAIT_MS fails with an error the page can retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seen: { signal?: AbortSignal | null }[] = [];
  const client = createApiClient({ getUserId: () => "user_alice", onUnauthenticated: () => {}, fetch: hangingFetch(seen) });
  const read = client("/api/dashboard");
  t.mock.timers.tick(READ_WAIT_MS - 1);
  assert.equal(seen[0].signal?.aborted, false);
  t.mock.timers.tick(1);
  await assert.rejects(read, (error: Failure) => error.name !== "AbortError" && error.code === "timeout" && error.status === 0 && /taking too long/.test(error.message));
});

test("a caller's own abort still ends a read as AbortError", async () => {
  const controller = new AbortController();
  const client = createApiClient({ getUserId: () => "user_alice", onUnauthenticated: () => {}, fetch: hangingFetch([]) });
  const read = client("/api/dashboard", { signal: controller.signal });
  controller.abort();
  await assert.rejects(read, (error: Error) => error.name === "AbortError");
});

test("writes have no time limit", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seen: { signal?: AbortSignal | null; method?: string }[] = [];
  const client = createApiClient({ getUserId: () => "user_alice", onUnauthenticated: () => {}, fetch: hangingFetch(seen) });
  for (const method of ["PUT", "POST", "DELETE"]) void client("/api/journal/2026-12-08", { method }).catch(() => {});
  t.mock.timers.tick(READ_WAIT_MS * 10);
  assert.deepEqual(seen.map((call) => [call.method, call.signal?.aborted ?? false]), [["PUT", false], ["POST", false], ["DELETE", false]]);
});

test("the read limit stops once the answer starts, so a long body can stream", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | null | undefined;
  const client = createApiClient({
    getUserId: () => "user_alice",
    onUnauthenticated: () => {},
    fetch: async (_path, init) => { signal = init?.signal; return Response.json({ ok: true }); }
  });
  assert.deepEqual(await client("/api/backup?markdown=1"), { ok: true });
  t.mock.timers.tick(READ_WAIT_MS * 2);
  assert.equal(signal?.aborted, false);
});

test("the account check before a save gives up after READ_WAIT_MS", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seen: { signal?: AbortSignal | null }[] = [];
  const check = checkAccount("user_alice", hangingFetch(seen));
  t.mock.timers.tick(READ_WAIT_MS);
  await assert.rejects(check, (error: Failure) => error.code === "timeout" && error.status === 0);
});

test("readWithLimit leaves a caller's abort as AbortError and a late answer as timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const stopped = readWithLimit(hangingFetch([]), "/api/auth/me", { signal: controller.signal });
  controller.abort();
  await assert.rejects(stopped, (error: Error) => error.name === "AbortError");
  const late = readWithLimit(hangingFetch([]), "/api/auth/me", { cache: "no-store" });
  t.mock.timers.tick(READ_WAIT_MS);
  await assert.rejects(late, (error: Failure) => error.name !== "AbortError" && error.code === "timeout");
});

test("the shell's session check goes through the read limit, so a stalled check ends in Retry", () => {
  const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /readWithLimit\(fetch, "\/api\/auth\/me", \{ cache: "no-store", signal: controller\.signal \}\)/);
  assert.doesNotMatch(shell, /fetch\("\/api\/auth\/me"/);
});
