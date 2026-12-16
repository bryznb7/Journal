import { aad, deriveSecrets, importJournalKey, makeJournalKey, parseRecoveryKey, recoveryWrapKey, seal, unwrapJournalKey, wrapForBoth, wrapJournalKey, type WrappedKeys } from "./crypto";
import { API_CONTRACT } from "./api";
import { saveDeviceKey } from "./device-key";

export type Encryption = "none" | "migrating" | "on";

export type SignedIn = { id: string; email: string; name: string; encryption: Encryption; keys: WrappedKeys | null };

export const DEFAULT_THOUGHT_TYPES = ["Gratitude", "Idea", "Question"];

type Failure = Error & { code?: string; status?: number };

export async function postJSON<T = void>(path: string, body: object, method = "POST", headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(path, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const result = response.status === 204 || response.status === 202 ? null : await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result?.error?.message ?? "Please try again.") as Failure;
    error.code = result?.error?.code;
    error.status = response.status;
    throw error;
  }
  return result as T;
}

export async function sendPassword<T>(path: string, email: string, password: string, extra: Record<string, string>): Promise<{ answer: T; wrapKey: CryptoKey }> {
  const { authSecret, wrapKey } = await deriveSecrets(email, password);
  try {
    return { answer: await postJSON<T>(path, { ...extra, password: authSecret }), wrapKey };
  } catch (failure) {
    if ((failure as Failure).code !== "password_upgrade") throw failure;
    return { answer: await postJSON<T>(path, { ...extra, password, authSecret }), wrapKey };
  }
}

export async function unlockWithWrapKey(userId: number, wrapped: string, wrapKey: CryptoKey): Promise<void> {
  const raw = await unwrapJournalKey(wrapped, wrapKey);
  await saveDeviceKey(userId, await importJournalKey(raw));
}

export async function unlockWithPassword(userId: number, email: string, password: string, keys: WrappedKeys): Promise<void> {
  const { wrapKey } = await deriveSecrets(email, password);
  await unlockWithWrapKey(userId, keys.password, wrapKey);
}

export async function unlockWithRecovery(userId: number, recoveryText: string, keys: WrappedKeys): Promise<Uint8Array> {
  const recovery = parseRecoveryKey(recoveryText);
  if (!recovery) throw Object.assign(new Error("That recovery key isn’t complete. It has 8 groups of 4 letters and numbers."), { code: "invalid_recovery" });
  const raw = await unwrapJournalKey(keys.recovery, await recoveryWrapKey(recovery));
  await saveDeviceKey(userId, await importJournalKey(raw));
  return raw;
}

export async function readKeys(): Promise<WrappedKeys & { version: number }> {
  const response = await fetch("/api/encryption/keys", { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body?.error?.message ?? "Unable to read your journal keys."), { code: body?.error?.code, status: response.status });
  return body;
}

export async function setUpKeys(options: { userId: number; email: string; password: string; recovery: Uint8Array }): Promise<Encryption> {
  const { authSecret, wrapKey } = await deriveSecrets(options.email, options.password);
  const raw = makeJournalKey();
  const wrapped = await wrapForBoth(raw, wrapKey, options.recovery);
  const key = await importJournalKey(raw);
  const types = await Promise.all(DEFAULT_THOUGHT_TYPES.map((name) => seal(key, aad(options.userId, "type"), name)));
  const headers = { "X-Daybook-Contract": String(API_CONTRACT) };
  let state: Encryption = "on";
  try {
    await postJSON("/api/encryption/setup", { currentPassword: authSecret, ...wrapped, types }, "POST", headers);
  } catch (failure) {
    if ((failure as Failure).code !== "journal_not_empty") throw failure;
    await postJSON("/api/encryption/begin", { currentPassword: authSecret, ...wrapped }, "POST", headers);
    state = "migrating";
  }
  await saveDeviceKey(options.userId, key);
  return state;
}

export function recoveryFile(formatted: string, email: string): string {
  return [
    "Nowment recovery key",
    "",
    `Account: ${email}`,
    `Recovery key: ${formatted}`,
    "",
    "This key opens your journal if you forget your password.",
    "Keep it somewhere safe and private. Anyone with this key and access to your email can read your journal.",
    ""
  ].join("\n");
}

export const passwordSecret = async (email: string, password: string) => (await deriveSecrets(email, password)).authSecret;

async function journalKeyFor(email: string, password: string): Promise<{ raw: Uint8Array; authSecret: string }> {
  const [{ authSecret, wrapKey }, keys] = await Promise.all([deriveSecrets(email, password), readKeys()]);
  try {
    return { raw: await unwrapJournalKey(keys.password, wrapKey), authSecret };
  } catch {
    throw Object.assign(new Error("That password doesn’t match this account."), { code: "invalid_credentials" });
  }
}

export async function passwordChange(email: string, current: string, next: string) {
  const { raw, authSecret } = await journalKeyFor(email, current);
  const fresh = await deriveSecrets(email, next);
  return { currentPassword: authSecret, newPassword: fresh.authSecret, keys: { password: await wrapJournalKey(raw, fresh.wrapKey) } };
}

export async function emailChange(email: string, newEmail: string, password: string) {
  const { raw, authSecret } = await journalKeyFor(email, password);
  const fresh = await deriveSecrets(newEmail, password);
  return { email: newEmail, currentPassword: authSecret, newPassword: fresh.authSecret, keys: { password: await wrapJournalKey(raw, fresh.wrapKey) } };
}

export async function renewRecoveryKey(email: string, password: string, recovery: Uint8Array): Promise<void> {
  const { raw, authSecret } = await journalKeyFor(email, password);
  const wrapped = await wrapJournalKey(raw, await recoveryWrapKey(recovery));
  await postJSON("/api/encryption/recovery", { currentPassword: authSecret, recovery: wrapped }, "PUT", { "X-Daybook-Contract": String(API_CONTRACT) });
}
