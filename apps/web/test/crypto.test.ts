import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  aad, countWords, DecryptError, deriveSecrets, emailSalt, excerptOf, formatRecoveryKey, importJournalKey, isEnvelope, 
  makeJournalKey, makeRecoveryKey, open, parseRecoveryKey, recoveryWrapKey, seal, unwrapJournalKey, wrapForBoth, wrapJournalKey
} from "../lib/crypto";

const FAST = 1000;

test("the salt is SHA-256 of the trimmed, lowercased email", async () => {
  const expected = createHash("sha256").update("dearo-kdf-v1:ann@example.test").digest();
  assert.deepEqual(Buffer.from(await emailSalt("  Ann@Example.TEST ")), expected);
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
