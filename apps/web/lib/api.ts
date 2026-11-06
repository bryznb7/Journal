export type ApiClient = <T>(path: string, init?: RequestInit) => Promise<T>;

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

export function createApiClient(options: {
  getUserId(): string | null;
  onUnauthenticated(): void | Promise<void>;
  fetch?: typeof globalThis.fetch;
}): ApiClient {
  const request = options.fetch ?? globalThis.fetch;

  return async <T>(path: string, init?: RequestInit): Promise<T> => {
    const userId = options.getUserId();
    if (!userId) throw new Error("You are signed out.");

    const response = await request(path, init);
    if (options.getUserId() !== userId) throw new Error("Your account changed. Reload to continue.");

    const body = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (options.getUserId() !== userId) throw new Error("Your account changed. Reload to continue.");
    if (!response.ok) {
      if (response.status === 401) await options.onUnauthenticated();
      throw Object.assign(new Error(body?.error?.message ?? "Request failed."), { status: response.status });
    }
    return body as T;
  };
}

export async function checkAccount(userId: string, request: typeof fetch = globalThis.fetch): Promise<void> {
  const response = await request("/api/auth/me", { cache: "no-store" });
  if (response.status === 401) throw new Error("Your account changed. Reload to continue.");
  if (!response.ok) throw Object.assign(new Error("Request failed."), { status: response.status });
  if ((await response.json()).id !== userId) throw new Error("Your account changed. Reload to continue.");
}
