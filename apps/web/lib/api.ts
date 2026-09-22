export type ApiClient = <T>(path: string, init?: RequestInit) => Promise<T>;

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
    if (!response.ok) {
      if (response.status === 401) await options.onUnauthenticated();
      throw new Error(body?.error?.message ?? "Request failed.");
    }
    return body as T;
  };
}
