import { fromBase64url, toBase64url } from "./passkeys";

export const KDF_ITERATIONS = 600_000;
export const KEY_VERSION = 1;
export const ENVELOPE_PREFIX = "e1.";
export const EXCERPT_LIMIT = 320;

const IV_BYTES = 12;
const TAG_BYTES = 16;
const RECOVERY_BYTES = 20;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export class DecryptError extends Error {
  constructor() {
    super("This text could not be unlocked.");
    this.name = "DecryptError";
  }
}

export type WrappedKeys = { password: string; recovery: string };
export type Secrets = { authSecret: string; wrapKey: CryptoKey };

const subtle = () => globalThis.crypto.subtle;
const random = (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length));
const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

export const normalEmail = (email: string) => email.trim().toLowerCase();

export async function emailSalt(email: string): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest("SHA-256", encoder.encode(`dearo-kdf-v1:${normalEmail(email)}`)));
}

async function hkdfBits(key: CryptoKey, info: string) {
  return new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encoder.encode(info) }, key, 256));
}

async function hkdfAesKey(material: Uint8Array, info: string) {
  const base = await subtle().importKey("raw", buffer(material), "HKDF", false, ["deriveKey", "deriveBits"]);
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encoder.encode(info) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function deriveSecrets(email: string, password: string, iterations = KDF_ITERATIONS): Promise<Secrets> {
  const base = await subtle().importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = await emailSalt(email);
  const master = new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: buffer(salt), iterations }, base, 256));
  const hkdf = await subtle().importKey("raw", buffer(master), "HKDF", false, ["deriveKey", "deriveBits"]);
  const authSecret = toBase64url(await hkdfBits(hkdf, "dearo-auth-v1"));
  const wrapKey = await subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encoder.encode("dearo-wrap-v1") }, hkdf, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return { authSecret, wrapKey };
}

export const makeRecoveryKey = () => random(RECOVERY_BYTES);

export function formatRecoveryKey(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += CROCKFORD[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join("-");
}

export function parseRecoveryKey(text: string): Uint8Array | null {
  const clean = text.toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  if (clean.length !== 32 || /[^0-9A-HJKMNP-TV-Z]/.test(clean)) return null;
  const out = new Uint8Array(RECOVERY_BYTES);
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const char of clean) {
    value = (value << 5) | CROCKFORD.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out[index++] = (value >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  return out;
}

export const recoveryWrapKey = (recovery: Uint8Array) => hkdfAesKey(recovery, "dearo-recovery-v1");

export const makeJournalKey = () => random(32);

export function importJournalKey(raw: Uint8Array, extractable = false): Promise<CryptoKey> {
  return subtle().importKey("raw", buffer(raw), { name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);
}

async function sealBytes(key: CryptoKey, aad: string, plain: Uint8Array): Promise<Uint8Array> {
  const iv = random(IV_BYTES);
  const sealed = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(aad) }, key, buffer(plain)));
  const out = new Uint8Array(IV_BYTES + sealed.length);
  out.set(iv);
  out.set(sealed, IV_BYTES);
  return out;
}

async function openBytes(key: CryptoKey, aad: string, sealed: Uint8Array): Promise<Uint8Array> {
  if (sealed.length < IV_BYTES + TAG_BYTES) throw new DecryptError();
  try {
    const plain = await subtle().decrypt({ name: "AES-GCM", iv: sealed.slice(0, IV_BYTES), additionalData: encoder.encode(aad) }, key, buffer(sealed.subarray(IV_BYTES)));
    return new Uint8Array(plain);
  } catch {
    throw new DecryptError();
  }
}

export const isEnvelope = (value: unknown): value is string => typeof value === "string" && value.startsWith(ENVELOPE_PREFIX) && /^e1\.[A-Za-z0-9_-]+$/.test(value);

export async function seal(key: CryptoKey, aad: string, text: string): Promise<string> {
  return ENVELOPE_PREFIX + toBase64url(await sealBytes(key, aad, encoder.encode(text)));
}

export async function open(key: CryptoKey, aad: string, envelope: string): Promise<string> {
  if (!isEnvelope(envelope)) throw new DecryptError();
  let sealed: Uint8Array;
  try {
    sealed = fromBase64url(envelope.slice(ENVELOPE_PREFIX.length));
  } catch {
    throw new DecryptError();
  }
  try {
    return decoder.decode(await openBytes(key, aad, sealed));
  } catch {
    throw new DecryptError();
  }
}

export const sealFile = sealBytes;
export const openFile = openBytes;

const JOURNAL_KEY_AAD = "dearo/e1/journal-key";

export async function wrapJournalKey(raw: Uint8Array, wrapKey: CryptoKey): Promise<string> {
  return ENVELOPE_PREFIX + toBase64url(await sealBytes(wrapKey, JOURNAL_KEY_AAD, raw));
}

export async function unwrapJournalKey(wrapped: string, wrapKey: CryptoKey): Promise<Uint8Array> {
  if (!isEnvelope(wrapped)) throw new DecryptError();
  const raw = await openBytes(wrapKey, JOURNAL_KEY_AAD, fromBase64url(wrapped.slice(ENVELOPE_PREFIX.length)));
  if (raw.length !== 32) throw new DecryptError();
  return raw;
}

export async function wrapForBoth(raw: Uint8Array, wrapKey: CryptoKey, recovery: Uint8Array): Promise<WrappedKeys> {
  return { password: await wrapJournalKey(raw, wrapKey), recovery: await wrapJournalKey(raw, await recoveryWrapKey(recovery)) };
}

export type Field =
  | "journal" | "journal-excerpt" | "thought-title" | "thought" | "thought-excerpt"
  | "type" | "wish-title" | "wish-notes" | "wish-category" | "place" | "media-meta" | "media" | "media-thumb";

export const aad = (userId: number, field: Field, scope?: string) => `dearo/e1/${userId}/${field}${scope ? `/${scope}` : ""}`;

const separators = /[\s\u0085]+/;
const words = /[^\s\u0085]+/g;

export const countWords = (text: string) => text.split(separators).filter(Boolean).length;

export function excerptOf(text: string, limit = EXCERPT_LIMIT): string {
  let collapsed = "";
  for (const [word] of text.matchAll(words)) {
    collapsed += collapsed ? ` ${word}` : word;
    if (collapsed.length > limit * 2) break;
  }
  const chars = Array.from(collapsed);
  return chars.length <= limit ? collapsed : `${chars.slice(0, limit - 1).join("").replace(/ +$/, "")}…`;
}
