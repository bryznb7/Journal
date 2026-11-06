import assert from "node:assert/strict";
import test from "node:test";
import { checkAccount, createApiClient, createShellIdentity } from "../lib/api";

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
  await assert.rejects(make(new Response("{}", { status: 503 }))("/x"), (e: any) => e.status === 503 && e instanceof Error && e.message === "Request failed.");
  await assert.rejects(
    make(Response.json({ error: { message: "No settings." } }, { status: 404 }))("/x"),
    (e: any) => e.status === 404 && e.message === "No settings."
  );
});

test("checkAccount accepts only the shell's user", async () => {
  const stub = (res: Response | Error) => (async (url: any, init?: any) => {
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
  await assert.rejects(checkAccount("7", stub(new Response("{}", { status: 503 }))), (e: any) => e.status === 503);
});
