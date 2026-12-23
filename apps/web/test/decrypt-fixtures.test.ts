import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { aad, deriveSecrets, importJournalKey, open, openFile, parseRecoveryKey, recoveryWrapKey, unwrapJournalKey, type Field } from "../lib/crypto";
import { openPlace, THOUGHT_PLACE_SCOPE } from "../lib/place";
import { fromBase64url } from "../lib/passkeys";
import { createVault } from "../lib/vault";

type Sealed = { scope: string | null; sealed: string; plain: string };
type Fixture = {
  format: string;
  email: string;
  password: string;
  authSecret: string;
  userId: number;
  recoveryKey: string;
  wrapped: { password: string; recovery: string };
  fields: Record<string, Sealed>;
  thoughtPlace: Sealed;
  files: Record<string, { scope: string; sealed: string; plainSha256: string }>;
};

const FIXTURE = new URL("./fixtures/crypto/e1.json", import.meta.url);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const f = JSON.parse(readFileSync(FIXTURE, "utf8")) as Fixture;

const union = /export type Field =([^;]+);/.exec(readFileSync(new URL("../lib/crypto.ts", import.meta.url), "utf8"))![1];
const FIELDS = [...union.matchAll(/"([^"]+)"/g)].map((match) => match[1]);

const passwordKey = async () => {
  const { wrapKey } = await deriveSecrets(f.email, f.password);
  return importJournalKey(await unwrapJournalKey(f.wrapped.password, wrapKey));
};

const recoveryKey = async () => importJournalKey(await unwrapJournalKey(f.wrapped.recovery, await recoveryWrapKey(parseRecoveryKey(f.recoveryKey)!)));

async function opensEverything(key: CryptoKey) {
  for (const [field, v] of Object.entries(f.fields)) assert.equal(await open(key, aad(f.userId, field as Field, v.scope ?? undefined), v.sealed), v.plain, field);
  assert.equal(f.thoughtPlace.scope, THOUGHT_PLACE_SCOPE);
  const vault = createVault(key, f.userId);
  for (const v of [f.fields.place, f.thoughtPlace]) assert.deepEqual(await openPlace(vault, v.sealed, v.scope!), JSON.parse(v.plain), `place ${v.scope}`);
}

test("the e1 fixture is the one committed, never regenerated", () => {
  assert.equal(sha256(readFileSync(FIXTURE)), "cddaf606d0040d112e1d50e9fc19b5ed7769d3319b0f4c3e0c5a54ed297d19ca");
});

test("an e1 password still derives the same sign-in secret", async () => {
  assert.equal((await deriveSecrets(f.email, f.password)).authSecret, f.authSecret);
});

test("an e1 journal still opens with the password", async () => {
  await opensEverything(await passwordKey());
});

test("an e1 journal still opens with the recovery key", async () => {
  await opensEverything(await recoveryKey());
});

test("e1 photo and audio bytes still open", async () => {
  const key = await passwordKey();
  assert.deepEqual(Object.keys(f.files).sort(), ["media", "media-thumb"]);
  for (const [field, v] of Object.entries(f.files)) assert.equal(sha256(await openFile(key, aad(f.userId, field as Field, v.scope), fromBase64url(v.sealed))), v.plainSha256, field);
});

test("the fixture covers every field the code seals", () => {
  assert.deepEqual(Object.keys(f.fields).sort(), [...FIELDS].sort());
});
