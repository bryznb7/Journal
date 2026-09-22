import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../lib/api";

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
