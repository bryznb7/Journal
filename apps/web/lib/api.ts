export const API_CONTRACT = 1;

const fail = (message: string, status: number, code: string) => Object.assign(new Error(message), { status, code });

export const unreachable = (e: unknown) => e instanceof TypeError || (e as { code?: unknown } | null)?.code === "timeout" || [502, 503, 504].includes((e as { status?: number } | null)?.status ?? 0);

export type ApiClient = <T>(path: string, init?: RequestInit) => Promise<T>;

export const READ_WAIT_MS = 30_000;

export async function readWithLimit(request: typeof fetch, path: string, init: RequestInit): Promise<Response> {
  if (init.method && init.method.toUpperCase() !== "GET") return request(path, init);
  const limit = new AbortController();
  const caller = init.signal;
  if (caller?.aborted) limit.abort(caller.reason);
  else caller?.addEventListener("abort", () => limit.abort(caller.reason), { once: true });
  let late = false;
  const timer = setTimeout(() => { late = true; limit.abort(); }, READ_WAIT_MS);
  try {
    return await request(path, { ...init, signal: limit.signal });
  } catch (cause) {
    if (late && !caller?.aborted) throw fail("Nowment is taking too long to answer. Check your connection and try again.", 0, "timeout");
    throw cause;
  } finally {
    clearTimeout(timer);
  }
}

export function createShellIdentity() {
  let shellUserId: string | null = null;
  let requestUserId: string | null = null;

  return {
    getUserId: () => requestUserId,
    getShellUserId: () => shellUserId,
    sync(userId: string | null) {
      if (!shellUserId) {
        if (!userId) return false;
        shellUserId = requestUserId = userId;
        return true;
      }
      if (userId !== shellUserId) {
        requestUserId = null;
        return false;
      }
      return requestUserId !== null;
    }
  };
}

export function browserTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""; } catch { return ""; }
}

export function createApiClient(options: {
  getUserId(): string | null;
  onUnauthenticated(): void | Promise<void>;
  onOutdated?(): void;
  fetch?: typeof globalThis.fetch;
}): ApiClient {
  const request = options.fetch ?? globalThis.fetch;

  return async <T>(path: string, init?: RequestInit): Promise<T> => {
    const userId = options.getUserId();
    if (!userId) throw fail("You are signed out.", 0, "signed_out");

    const headers = new Headers(init?.headers);
    headers.set("X-Nowment-Contract", String(API_CONTRACT));
    const timeZone = browserTimeZone();
    if (timeZone) headers.set("X-Nowment-Time-Zone", timeZone);
    const response = await readWithLimit(request, path, { ...init, headers });
    if (options.getUserId() !== userId) throw fail("Your account changed. Reload to continue.", 0, "account_changed");

    const body = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (options.getUserId() !== userId) throw fail("Your account changed. Reload to continue.", 0, "account_changed");
    if (!response.ok) {
      const code = body?.error?.code ?? "";
      if (response.status === 401) await options.onUnauthenticated();
      if (response.status === 426 && code === "client_outdated") options.onOutdated?.();
      throw fail(body?.error?.message ?? "Request failed.", response.status, code);
    }
    return body as T;
  };
}

export async function checkAccount(userId: string, request: typeof fetch = globalThis.fetch): Promise<void> {
  const response = await readWithLimit(request, "/api/auth/me", { cache: "no-store" });
  if (response.status === 401) throw new Error("Your account changed. Reload to continue.");
  if (!response.ok) throw Object.assign(new Error("Request failed."), { status: response.status });
  if ((await response.json()).id !== userId) throw new Error("Your account changed. Reload to continue.");
}
