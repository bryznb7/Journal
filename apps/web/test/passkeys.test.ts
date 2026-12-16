import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  addPasskey, assertionJSON, conditionalAvailable, creationOptions, fromBase64url, ipHost, passkeyDates, passkeyMessage, passkeySupport,
  PASSKEY_MAX, PASSKEY_RENEW_MS, registrationJSON, requestOptions, signInWithPasskey, toBase64url, whenSeen, withoutPasskey, withPasskey, type Passkey
} from "../lib/passkeys";

const stated = JSON.parse(readFileSync(new URL("../../../apps/api/internal/auth/testdata/stated-limits.json", import.meta.url), "utf8"));

const bytes = (...values: number[]) => new Uint8Array(values);

test("base64url round-trips every length and byte without padding", () => {
  for (let length = 0; length <= 40; length++) {
    const value = Uint8Array.from({ length }, (_, i) => (i * 97 + length * 31) % 256);
    const encoded = toBase64url(value);
    assert.doesNotMatch(encoded, /[+/=]/);
    assert.equal(encoded, Buffer.from(value).toString("base64url"));
    assert.deepEqual(fromBase64url(encoded), value);
  }
  assert.equal(toBase64url(bytes(0xfb, 0xff, 0xbf)), "-_-_");
  assert.equal(toBase64url(bytes(1, 2, 3, 4).buffer), "AQIDBA");
  assert.equal(toBase64url(new Uint8Array(bytes(9, 1, 2, 3, 9).buffer, 1, 3)), "AQID");
});

test("base64url refuses standard base64 and impossible lengths", () => {
  for (const bad of ["ab+c", "ab/c", "AQID=", "A", "AQIDB", "a b"]) assert.throws(() => fromBase64url(bad), TypeError, bad);
  assert.deepEqual(fromBase64url(""), bytes());
});

const creation: PublicKeyCredentialCreationOptionsJSON = {
  rp: { id: "localhost", name: "Nowment" },
  user: { id: "AQID", name: "me@example.test", displayName: "Me" },
  challenge: "BAUG",
  pubKeyCredParams: [{ type: "public-key", alg: -8 }, { type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
  timeout: 300000,
  excludeCredentials: [{ type: "public-key", id: "BwgJ", transports: ["internal"] }],
  authenticatorSelection: { requireResidentKey: true, residentKey: "required", userVerification: "required" },
};

test("creation options decode the ids and the challenge and keep the rest", () => {
  const options = creationOptions(creation);
  assert.deepEqual(options.user, { id: bytes(1, 2, 3), name: "me@example.test", displayName: "Me" });
  assert.deepEqual(options.challenge, bytes(4, 5, 6));
  assert.deepEqual(options.excludeCredentials, [{ type: "public-key", id: bytes(7, 8, 9), transports: ["internal"] }]);
  assert.deepEqual(options.rp, creation.rp);
  assert.deepEqual(options.pubKeyCredParams, creation.pubKeyCredParams);
  assert.deepEqual(options.authenticatorSelection, creation.authenticatorSelection);
  assert.equal(options.timeout, 300000);
  assert.equal(options.attestation, "none");
  assert.equal("extensions" in options, false);
  assert.deepEqual(creationOptions({ ...creation, excludeCredentials: undefined }).excludeCredentials, []);
});

test("request options ask for user verification and name no credential", () => {
  const options = requestOptions({ challenge: "AQID", timeout: 300000, rpId: "localhost", userVerification: "required" });
  assert.deepEqual(options, { challenge: bytes(1, 2, 3), timeout: 300000, rpId: "localhost", allowCredentials: [], userVerification: "required" });
  assert.equal(requestOptions({ challenge: "" }).userVerification, "required");
});

const rawId = bytes(250, 251, 252).buffer;

function fakeRegistration(attachment: string | null, transports?: string[]) {
  return {
    rawId, id: "ignored", type: "public-key", authenticatorAttachment: attachment,
    response: { clientDataJSON: bytes(1).buffer, attestationObject: bytes(2, 3).buffer, ...(transports ? { getTransports: () => transports } : {}) },
  } as unknown as PublicKeyCredential;
}

function fakeAssertion(userHandle: ArrayBuffer | null) {
  return {
    rawId, id: "ignored", type: "public-key", authenticatorAttachment: "cross-platform",
    response: { clientDataJSON: bytes(1).buffer, authenticatorData: bytes(2).buffer, signature: bytes(3, 4).buffer, userHandle },
  } as unknown as PublicKeyCredential;
}

test("a new credential becomes JSON with empty extension results", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(registrationJSON(fakeRegistration("platform", ["internal", "hybrid"])))), {
    id: "-vv8", rawId: "-vv8", type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {},
    response: { clientDataJSON: "AQ", attestationObject: "AgM", transports: ["internal", "hybrid"] },
  });
  const bare = JSON.parse(JSON.stringify(registrationJSON(fakeRegistration(null))));
  assert.equal("authenticatorAttachment" in bare, false);
  assert.deepEqual(bare.response.transports, []);
});

test("an assertion becomes JSON with the user handle when there is one", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(assertionJSON(fakeAssertion(bytes(9, 9).buffer)))), {
    id: "-vv8", rawId: "-vv8", type: "public-key", authenticatorAttachment: "cross-platform", clientExtensionResults: {},
    response: { clientDataJSON: "AQ", authenticatorData: "Ag", signature: "AwQ", userHandle: "CQk" },
  });
  assert.equal("userHandle" in JSON.parse(JSON.stringify(assertionJSON(fakeAssertion(null)))).response, false);
});

test("passkeys are off on an IP address and need WebAuthn in a secure context elsewhere", () => {
  for (const host of ["127.0.0.1", "10.0.0.2", "[::1]", "::1"]) assert.equal(ipHost(host), true, host);
  for (const host of ["localhost", "dearo.example", "1.2.3.example"]) assert.equal(ipHost(host), false, host);
  const scope = (hostname: string, secure = true, webauthn = true) => ({
    isSecureContext: secure, location: { hostname }, navigator: { credentials: {} }, PublicKeyCredential: webauthn ? function PublicKeyCredential() {} : undefined,
  });
  assert.equal(passkeySupport(scope("127.0.0.1")), "off");
  assert.equal(passkeySupport(scope("localhost")), "ready");
  assert.equal(passkeySupport(scope("dearo.example", false)), "unsupported");
  assert.equal(passkeySupport(scope("dearo.example", true, false)), "unsupported");
});

test("conditional mediation counts only when the browser says yes", async () => {
  assert.equal(await conditionalAvailable({}), false);
  assert.equal(await conditionalAvailable({ PublicKeyCredential: {} }), false);
  assert.equal(await conditionalAvailable({ PublicKeyCredential: { isConditionalMediationAvailable: async () => true } }), true);
  assert.equal(await conditionalAvailable({ PublicKeyCredential: { isConditionalMediationAvailable: async () => { throw new Error("no"); } } }), false);
});

type Call = { path: string; body: Record<string, unknown>; signal?: AbortSignal | null };

function server(replies: Record<string, [number, unknown]>) {
  const calls: Call[] = [];
  const fetcher = (async (path: string, init: RequestInit) => {
    calls.push({ path, body: JSON.parse(String(init.body)), signal: init.signal });
    const [status, body] = replies[path];
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, fetcher };
}

const added: Passkey = { id: "7", name: "Passkey on Windows", createdAt: "2026-12-01T12:00:00Z", lastUsedAt: null, synced: false };

test("adding a passkey sends the password, the decoded options and the new credential", async () => {
  const { calls, fetcher } = server({
    "/api/account/passkeys/begin": [200, { ceremony: "c1", options: creation }],
    "/api/account/passkeys/finish": [201, { passkey: added }],
  });
  let asked: CredentialCreationOptions | undefined;
  const credentials = { create: async (options: CredentialCreationOptions) => { asked = options; return fakeRegistration("platform", ["internal"]); }, get: async () => null };
  assert.deepEqual(await addPasskey("my password 123", fetcher, credentials), added);
  assert.deepEqual(calls.map((call) => [call.path, call.body.password ?? call.body.ceremony]), [["/api/account/passkeys/begin", "my password 123"], ["/api/account/passkeys/finish", "c1"]]);
  assert.deepEqual(asked?.publicKey?.challenge, bytes(4, 5, 6));
  assert.equal((calls[1].body.credential as { rawId: string }).rawId, "-vv8");
});

test("a wrong password stops before the browser is asked", async () => {
  const { calls, fetcher } = server({ "/api/account/passkeys/begin": [401, { error: { code: "invalid_credentials", message: "Current password is incorrect." } }] });
  let asked = false;
  const credentials = { create: async () => { asked = true; return null; }, get: async () => null };
  await assert.rejects(addPasskey("wrong", fetcher, credentials), (problem: Error & { code?: string; status?: number }) => {
    assert.equal(problem.code, "invalid_credentials");
    assert.equal(problem.status, 401);
    assert.equal(passkeyMessage(problem, "add"), "Current password is incorrect.");
    return true;
  });
  assert.equal(asked, false);
  assert.equal(calls.length, 1);
});

test("a cancelled browser dialog sends nothing to finish", async () => {
  const { calls, fetcher } = server({ "/api/account/passkeys/begin": [200, { ceremony: "c1", options: creation }] });
  const credentials = { create: async () => { throw new DOMException("cancelled", "NotAllowedError"); }, get: async () => null };
  await assert.rejects(addPasskey("pw", fetcher, credentials), (problem: Error) => passkeyMessage(problem, "add") === "No passkey was added.");
  const empty = { create: async () => null, get: async () => null };
  await assert.rejects(addPasskey("pw", fetcher, empty), (problem: Error) => problem.name === "NotAllowedError");
  assert.equal(calls.filter((call) => call.path.endsWith("finish")).length, 0);
});

test("signing in with a passkey runs begin, the browser and finish with one signal", async () => {
  const { calls, fetcher } = server({
    "/api/auth/passkey/begin": [200, { ceremony: "c2", options: { challenge: "AQID", rpId: "localhost", userVerification: "required" } }],
    "/api/auth/passkey/finish": [200, { id: "1" }],
  });
  const controller = new AbortController();
  let asked: CredentialRequestOptions | undefined;
  const credentials = { create: async () => null, get: async (options: CredentialRequestOptions) => { asked = options; return fakeAssertion(bytes(5).buffer); } };
  await signInWithPasskey("conditional", controller.signal, fetcher, credentials);
  assert.equal(asked?.mediation, "conditional");
  assert.equal(asked?.signal, controller.signal);
  assert.deepEqual(asked?.publicKey?.challenge, bytes(1, 2, 3));
  assert.deepEqual(calls.map((call) => call.path), ["/api/auth/passkey/begin", "/api/auth/passkey/finish"]);
  assert.ok(calls.every((call) => call.signal === controller.signal));
  assert.deepEqual(calls[0].body, {});
  assert.equal(calls[1].body.ceremony, "c2");
  assert.equal((calls[1].body.credential as { response: { userHandle: string } }).response.userHandle, "BQ");
});

test("a refused passkey sign-in shows the server's words", async () => {
  const { fetcher } = server({
    "/api/auth/passkey/begin": [200, { ceremony: "c2", options: { challenge: "AQID" } }],
    "/api/auth/passkey/finish": [401, { error: { code: "passkey_failed", message: "That passkey didn't work. Try again, or sign in with your email and password." } }],
  });
  const credentials = { create: async () => null, get: async () => fakeAssertion(null) };
  await assert.rejects(signInWithPasskey(undefined, new AbortController().signal, fetcher, credentials),
    (problem: Error) => passkeyMessage(problem, "sign-in") === "That passkey didn't work. Try again, or sign in with your email and password.");
});

test("browser errors read as plain words, and an abort says nothing", () => {
  assert.equal(passkeyMessage(new DOMException("x", "AbortError"), "sign-in"), "");
  assert.match(passkeyMessage(new DOMException("x", "NotAllowedError"), "sign-in"), /^No passkey was used/);
  assert.equal(passkeyMessage(new DOMException("x", "InvalidStateError"), "add"), "This device already has a passkey for your Nowment account.");
  assert.match(passkeyMessage(new DOMException("x", "SecurityError"), "add"), /can’t add a passkey here/);
  assert.match(passkeyMessage(new TypeError("Failed to fetch"), "sign-in"), /Check your connection/);
  for (const action of ["add", "sign-in"] as const) {
    for (const name of ["NotAllowedError", "InvalidStateError", "SecurityError", "NotSupportedError", "UnknownError"]) {
      const message = passkeyMessage(new DOMException("x", name), action);
      assert.doesNotMatch(message, /!|Daybook|WebAuthn/, `${action} ${name}`);
    }
  }
});

test("dates say when a passkey was added and last used", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  assert.equal(passkeyDates({ createdAt: "2026-03-03T12:00:00Z", lastUsedAt: null }, now), "Added 3 March · Not used yet");
  assert.equal(passkeyDates({ createdAt: "2025-11-20T12:00:00Z", lastUsedAt: "2026-12-06T12:00:00Z" }, now), "Added 20 November 2025 · Last used 6 December");
});

test("the list adds, replaces and drops one passkey at a time", () => {
  const second = { ...added, id: "8", name: "Security key or phone" };
  assert.deepEqual(withPasskey([added], second), [added, second]);
  assert.deepEqual(withPasskey([added, second], { ...added, name: "Laptop" }).map((item) => item.name), ["Laptop", "Security key or phone"]);
  assert.deepEqual(withoutPasskey([added, second], "7"), [second]);
});

test("the sign-in email field invites passkey autofill and the Security pane shows the Passkeys block", () => {
  const forms = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  assert.match(forms, /autoComplete="username webauthn"/);
  assert.match(forms, /Sign in with a passkey/);
  const page = readFileSync(new URL("../features/account/account-page.tsx", import.meta.url), "utf8");
  assert.match(page, /<TwoFactorCard \/>\s*<PasskeysCard \/>\s*<PasswordBlock \/>/);
});

test("the web keeps the API's passkey limit and renews the autofill request inside the ceremony lifetime", () => {
  assert.equal(PASSKEY_MAX, stated.passkeys);
  assert.ok(PASSKEY_RENEW_MS < stated.passkeyMinutes * 60 * 1000);
  const card = readFileSync(new URL("../features/account/passkeys-card.tsx", import.meta.url), "utf8");
  assert.match(card, /You have 10 passkeys, the most Nowment keeps/);
  assert.match(card, /className="secondary" onClick=\{openAdd\}>Add a passkey/);
  assert.doesNotMatch(card, /className="primary"/);
});

function page(visibilityState: DocumentVisibilityState) {
  const target = new EventTarget();
  return Object.assign(target, { visibilityState });
}

function clock() {
  const timers = new Map<number, { callback: () => void; delay: number }>();
  let next = 0;
  return {
    timers,
    setTimer: (callback: () => void, delay: number) => { timers.set(++next, { callback, delay }); return next; },
    clearTimer: (timer: unknown) => { timers.delete(timer as number); },
    fire: () => { for (const [id, { callback }] of [...timers]) { timers.delete(id); callback(); } },
  };
}

test("a visible page runs the passkey request once its delay ends", () => {
  const doc = page("visible");
  const time = clock();
  let runs = 0;
  whenSeen(() => runs++, PASSKEY_RENEW_MS, { doc, ...time });
  assert.equal(runs, 0);
  assert.equal([...time.timers.values()][0].delay, PASSKEY_RENEW_MS);
  time.fire();
  assert.equal(runs, 1);
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(runs, 1);
});

test("a hidden page waits until it is seen again before it asks the server", () => {
  const doc = page("hidden");
  const time = clock();
  let runs = 0;
  whenSeen(() => runs++, 0, { doc, ...time });
  time.fire();
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(runs, 0);
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(runs, 1);
});

test("stopping before the delay or while hidden means the request never starts", () => {
  const time = clock();
  let runs = 0;
  const early = page("visible");
  whenSeen(() => runs++, PASSKEY_RENEW_MS, { doc: early, ...time })();
  assert.equal(time.timers.size, 0);
  const hidden = page("hidden");
  const stop = whenSeen(() => runs++, 0, { doc: hidden, ...time });
  time.fire();
  stop();
  hidden.visibilityState = "visible";
  hidden.dispatchEvent(new Event("visibilitychange"));
  assert.equal(runs, 0);
});

test("the sign-in page starts and renews its autofill request only while it is seen", () => {
  const hook = readFileSync(new URL("../features/account/passkey-sign-in.ts", import.meta.url), "utf8");
  assert.match(hook, /whenSeen\(\(\) => void watch\(\), 0\)/);
  assert.match(hook, /whenSeen\(\(\) => setRound\(\(value\) => value \+ 1\), PASSKEY_RENEW_MS\)/);
  assert.doesNotMatch(hook, /setTimeout/);
});
