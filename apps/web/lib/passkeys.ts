import { dayMonth, localDateString } from "./dates";

export type Passkey = {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  synced: boolean;
};

export type Passkeys = { passkeys: Passkey[] };

export type PasskeySupport = "off" | "unsupported" | "ready";

export type PasskeyProblem = Error & { code?: string; status?: number };

type Ceremony<T> = { ceremony: string; options: T };

type Credentials = Pick<CredentialsContainer, "create" | "get">;

type Scope = {
  isSecureContext: boolean;
  location: { hostname: string };
  navigator: { credentials?: unknown };
  PublicKeyCredential?: unknown;
};

export const PASSKEY_MAX = 10;
export const PASSKEY_NAME_MAX = 64;
export const PASSKEY_RENEW_MS = 4 * 60 * 1000;

export function toBase64url(bytes: ArrayBuffer | ArrayBufferView): string {
  const view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) throw new TypeError("Not base64url.");
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function descriptor(item: PublicKeyCredentialDescriptorJSON): PublicKeyCredentialDescriptor {
  return { type: "public-key", id: fromBase64url(item.id), ...(item.transports ? { transports: item.transports as AuthenticatorTransport[] } : {}) };
}

export function creationOptions(json: PublicKeyCredentialCreationOptionsJSON): PublicKeyCredentialCreationOptions {
  return {
    rp: json.rp,
    user: { id: fromBase64url(json.user.id), name: json.user.name, displayName: json.user.displayName },
    challenge: fromBase64url(json.challenge),
    pubKeyCredParams: json.pubKeyCredParams,
    timeout: json.timeout,
    excludeCredentials: (json.excludeCredentials ?? []).map(descriptor),
    authenticatorSelection: json.authenticatorSelection,
    attestation: (json.attestation ?? "none") as AttestationConveyancePreference,
  };
}

export function requestOptions(json: PublicKeyCredentialRequestOptionsJSON): PublicKeyCredentialRequestOptions {
  return {
    challenge: fromBase64url(json.challenge),
    timeout: json.timeout,
    rpId: json.rpId,
    allowCredentials: (json.allowCredentials ?? []).map(descriptor),
    userVerification: (json.userVerification ?? "required") as UserVerificationRequirement,
  };
}

function credentialFields(credential: PublicKeyCredential) {
  const id = toBase64url(credential.rawId);
  return { id, rawId: id, type: credential.type, authenticatorAttachment: credential.authenticatorAttachment ?? undefined, clientExtensionResults: {} };
}

export function registrationJSON(credential: PublicKeyCredential) {
  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    ...credentialFields(credential),
    response: {
      clientDataJSON: toBase64url(response.clientDataJSON),
      attestationObject: toBase64url(response.attestationObject),
      transports: typeof response.getTransports === "function" ? response.getTransports() : [],
    },
  };
}

export function assertionJSON(credential: PublicKeyCredential) {
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    ...credentialFields(credential),
    response: {
      clientDataJSON: toBase64url(response.clientDataJSON),
      authenticatorData: toBase64url(response.authenticatorData),
      signature: toBase64url(response.signature),
      userHandle: response.userHandle ? toBase64url(response.userHandle) : undefined,
    },
  };
}

export function ipHost(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith("[") || hostname.includes(":");
}

export function passkeySupport(scope: Scope): PasskeySupport {
  if (ipHost(scope.location.hostname)) return "off";
  return scope.isSecureContext && typeof scope.PublicKeyCredential === "function" && !!scope.navigator.credentials ? "ready" : "unsupported";
}

export async function conditionalAvailable(scope: { PublicKeyCredential?: { isConditionalMediationAvailable?: () => Promise<boolean> } }): Promise<boolean> {
  try { return (await scope.PublicKeyCredential?.isConditionalMediationAvailable?.()) === true; }
  catch { return false; }
}

async function post<T>(fetcher: typeof fetch, path: string, body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetcher(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  const result = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result?.error?.message ?? "Please try again."), { code: result?.error?.code, status: response.status });
  return result as T;
}

function publicKeyCredential(credential: Credential | null): PublicKeyCredential {
  if (!credential || !("rawId" in credential)) throw new DOMException("No passkey came back.", "NotAllowedError");
  return credential as PublicKeyCredential;
}

export async function addPasskey(password: string, fetcher: typeof fetch = fetch, credentials: Credentials = navigator.credentials): Promise<Passkey> {
  const begun = await post<Ceremony<PublicKeyCredentialCreationOptionsJSON>>(fetcher, "/api/account/passkeys/begin", { password });
  const credential = publicKeyCredential(await credentials.create({ publicKey: creationOptions(begun.options) }));
  const body = await post<{ passkey: Passkey }>(fetcher, "/api/account/passkeys/finish", { ceremony: begun.ceremony, credential: registrationJSON(credential) });
  return body.passkey;
}

export async function signInWithPasskey(mediation: CredentialMediationRequirement | undefined, signal: AbortSignal, fetcher: typeof fetch = fetch, credentials: Credentials = navigator.credentials): Promise<void> {
  const begun = await post<Ceremony<PublicKeyCredentialRequestOptionsJSON>>(fetcher, "/api/auth/passkey/begin", {}, signal);
  const credential = publicKeyCredential(await credentials.get({ publicKey: requestOptions(begun.options), mediation, signal }));
  await post(fetcher, "/api/auth/passkey/finish", { ceremony: begun.ceremony, credential: assertionJSON(credential) }, signal);
}

type Seen = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

export function whenSeen(
  run: () => void,
  delay: number,
  options: { doc?: Seen; setTimer?: (callback: () => void, delay: number) => unknown; clearTimer?: (timer: unknown) => void } = {},
): () => void {
  const doc = options.doc ?? document;
  const setTimer = options.setTimer ?? ((callback: () => void, wait: number) => setTimeout(callback, wait));
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let done = false;
  const look = () => {
    if (done || doc.visibilityState !== "visible") return;
    done = true;
    doc.removeEventListener("visibilitychange", look);
    run();
  };
  const timer = setTimer(() => {
    doc.addEventListener("visibilitychange", look);
    look();
  }, delay);
  return () => {
    done = true;
    clearTimer(timer);
    doc.removeEventListener("visibilitychange", look);
  };
}

export function fromServer(problem: unknown): problem is PasskeyProblem {
  return problem instanceof Error && typeof (problem as PasskeyProblem).status === "number";
}

export function passkeyMessage(problem: unknown, action: "add" | "sign-in"): string {
  if (fromServer(problem)) return problem.message;
  const name = problem instanceof Error ? problem.name : "";
  if (name === "AbortError") return "";
  if (name === "NotAllowedError") return action === "add" ? "No passkey was added." : "No passkey was used. Try again, or sign in with your email and password.";
  if (name === "InvalidStateError" && action === "add") return "This device already has a passkey for your Nowment account.";
  if (name === "SecurityError" || name === "NotSupportedError") return action === "add"
    ? "This browser can’t add a passkey here. Try another browser or device."
    : "This browser can’t use a passkey here. Sign in with your email and password.";
  return "That didn’t work. Check your connection and try again.";
}

export function passkeyDates(passkey: Pick<Passkey, "createdAt" | "lastUsedAt">, now: Date): string {
  const today = localDateString(now);
  const day = (iso: string) => dayMonth(localDateString(new Date(iso)), today);
  return `Added ${day(passkey.createdAt)} · ${passkey.lastUsedAt ? `Last used ${day(passkey.lastUsedAt)}` : "Not used yet"}`;
}

export function withoutPasskey(passkeys: Passkey[], id: string): Passkey[] {
  return passkeys.filter((passkey) => passkey.id !== id);
}

export function withPasskey(passkeys: Passkey[], passkey: Passkey): Passkey[] {
  return passkeys.some((item) => item.id === passkey.id) ? passkeys.map((item) => item.id === passkey.id ? passkey : item) : [...passkeys, passkey];
}
