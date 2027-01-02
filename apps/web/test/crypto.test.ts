import assert from "node:assert/strict";
import { createHash, hkdfSync, pbkdf2Sync } from "node:crypto";
import test from "node:test";
import {
  aad, countWords, DecryptError, deriveSecrets, emailSalt, excerptOf, formatRecoveryKey, importJournalKey, isEnvelope, KDF_ITERATIONS,
  makeJournalKey, makeRecoveryKey, open, parseRecoveryKey, recoveryWrapKey, seal, unwrapJournalKey, wrapForBoth, wrapJournalKey
} from "../lib/crypto";

const FAST = 1000;

test("the KDF is PBKDF2-SHA256 at 600,000 iterations", () => {
  assert.equal(KDF_ITERATIONS, 600_000);
});

test("the salt is SHA-256 of the trimmed, lowercased email", async () => {
  const expected = createHash("sha256").update("dearo-kdf-v1:ann@example.test").digest();
  assert.deepEqual(Buffer.from(await emailSalt("  Ann@Example.TEST ")), expected);
});

test("the auth secret matches an independent PBKDF2 and HKDF", async () => {
  const salt = createHash("sha256").update("dearo-kdf-v1:ann@example.test").digest();
  const master = pbkdf2Sync("correct horse battery", salt, FAST, 32, "sha256");
  const expected = Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "dearo-auth-v1", 32)).toString("base64url");
  const { authSecret } = await deriveSecrets("ann@example.test", "correct horse battery", FAST);
  assert.equal(authSecret, expected);
  assert.match(authSecret, /^[A-Za-z0-9_-]{43}$/);
});

test("the auth secret changes with the email and the password", async () => {
  const a = await deriveSecrets("ann@example.test", "correct horse battery", FAST);
  const b = await deriveSecrets("bob@example.test", "correct horse battery", FAST);
  const c = await deriveSecrets("ann@example.test", "correct horse battery!", FAST);
  assert.notEqual(a.authSecret, b.authSecret);
  assert.notEqual(a.authSecret, c.authSecret);
});

test("a recovery key is 32 Crockford characters in 8 groups and parses back", () => {
  for (let i = 0; i < 50; i++) {
    const key = makeRecoveryKey();
    const text = formatRecoveryKey(key);
    assert.match(text, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.deepEqual(parseRecoveryKey(text), key);
    assert.deepEqual(parseRecoveryKey(text.toLowerCase().replace(/-/g, " ")), key);
  }
});

test("a recovery key forgives I, L and O and refuses anything else", () => {
  const key = new Uint8Array(20);
  assert.equal(formatRecoveryKey(key), "0000-0000-0000-0000-0000-0000-0000-0000");
  assert.deepEqual(parseRecoveryKey("OOOO-oooo-0000-0000-0000-0000-0000-0000"), key);
  assert.deepEqual(parseRecoveryKey("1111-1111-1111-1111-1111-1111-1111-1111"), parseRecoveryKey("IIII-LLLL-iiii-llll-1111-1111-1111-1111"));
  assert.equal(parseRecoveryKey("0000-0000"), null);
  assert.equal(parseRecoveryKey("UUUU-0000-0000-0000-0000-0000-0000-0000"), null);
});

test("seal and open round-trip text, and any other place refuses it", async () => {
  const key = await importJournalKey(makeJournalKey());
  const place = aad(7, "journal", "2026-12-09");
  const envelope = await seal(key, place, "Dear diary, ☀️ \u0000 ok");
  assert.ok(isEnvelope(envelope));
  assert.notEqual(envelope, await seal(key, place, "Dear diary, ☀️ \u0000 ok"));
  assert.equal(await open(key, place, envelope), "Dear diary, ☀️ \u0000 ok");
  await assert.rejects(open(key, aad(7, "journal", "2026-12-10"), envelope), DecryptError);
  await assert.rejects(open(key, aad(8, "journal", "2026-12-09"), envelope), DecryptError);
  await assert.rejects(open(key, aad(7, "thought"), envelope), DecryptError);
  await assert.rejects(open(await importJournalKey(makeJournalKey()), place, envelope), DecryptError);
  await assert.rejects(open(key, place, `${envelope.slice(0, -2)}AA`), DecryptError);
  await assert.rejects(open(key, place, "plain text"), DecryptError);
  await assert.rejects(open(key, place, "e1.A"), DecryptError);
});

test("the journal key unwraps with the password key and the recovery key, and nothing else", async () => {
  const raw = makeJournalKey();
  const recovery = makeRecoveryKey();
  const { wrapKey } = await deriveSecrets("ann@example.test", "correct horse battery", FAST);
  const wrapped = await wrapForBoth(raw, wrapKey, recovery);
  assert.deepEqual(await unwrapJournalKey(wrapped.password, wrapKey), raw);
  assert.deepEqual(await unwrapJournalKey(wrapped.recovery, await recoveryWrapKey(recovery)), raw);
  const wrong = await deriveSecrets("ann@example.test", "wrong horse battery", FAST);
  await assert.rejects(unwrapJournalKey(wrapped.password, wrong.wrapKey), DecryptError);
  await assert.rejects(unwrapJournalKey(wrapped.recovery, await recoveryWrapKey(makeRecoveryKey())), DecryptError);
  await assert.rejects(unwrapJournalKey(await wrapJournalKey(new Uint8Array(16), wrapKey), wrapKey), DecryptError);
});

test("words split on whitespace, NEL included, and excerpts collapse it to 320 characters", () => {
  assert.equal(countWords("  one\ttwo\u0085three four ﻿ "), 4);
  assert.equal(countWords(" \n\t　"), 0);
  assert.equal(excerptOf("  a \n\n b\tc "), "a b c");
  const long = "😀".repeat(400);
  const cut = excerptOf(long);
  assert.equal(Array.from(cut).length, 320);
  assert.ok(cut.endsWith("…"));
  assert.equal(excerptOf("x".repeat(320)), "x".repeat(320));
});

test("an excerpt is the same whether its text ends at the cut or runs on", () => {
  const whole = (text: string, limit: number) => {
    const chars = Array.from(text.split(/[\s\u0085]+/).filter(Boolean).join(" "));
    return chars.length <= limit ? chars.join("") : `${chars.slice(0, limit - 1).join("").replace(/ +$/, "")}…`;
  };
  const parts = ["a", "word", "😀", "👩‍👧", "\ud800", "\udc00", "é", " ", "\n\n", "\u0085", "\ufeff", "\u3000", "\u200b", "x".repeat(9)];
  for (let seed = 0; seed < 3000; seed++) {
    const text = Array.from({ length: seed % 37 }, (_, index) => parts[(Math.imul(seed * 41 + index + 1, 2654435761) >>> 16) % parts.length]).join("");
    for (const limit of [1, 2, 7, 20]) assert.equal(excerptOf(text, limit), whole(text, limit));
  }
});
