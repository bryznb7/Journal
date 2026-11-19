import type { Thought } from "./types";

export type ThoughtDraft = Pick<Thought, "typeId" | "title" | "content">;
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function forgetThoughtCreate(draftKey: string, storage: DraftStorage = localStorage): void { storage.removeItem(`${draftKey}:created`); }

export function isThoughtId(value: string): boolean {
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
}

export function parseThoughtDraft(value: string): ThoughtDraft {
  let draft: unknown;
  try { draft = JSON.parse(value); } catch { throw new Error("Invalid thought draft."); }
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) throw new Error("Invalid thought draft.");
  const item = draft as Record<string, unknown>;
  if ((item.typeId !== null && (!Number.isSafeInteger(item.typeId) || Number(item.typeId) <= 0)) ||
    (item.title !== null && typeof item.title !== "string") || typeof item.content !== "string") {
    throw new Error("Invalid thought draft.");
  }
  return { typeId: item.typeId as number | null, title: item.title as string | null, content: item.content };
}

export function createThoughtSave(request: (path: string, init: RequestInit) => Promise<Pick<Thought, "id">>, initialId: number | null, onCreated: (id: number) => void, draftKey?: string, storage?: DraftStorage) {
  let id = initialId;
  return async (value: string): Promise<void> => {
    const draft = parseThoughtDraft(value);
    // Read lazily so saves without a draft key never touch localStorage.
    const store = draftKey ? storage ?? localStorage : null;
    const createdKey = `${draftKey}:created`;
    if (id === null && store) {
      const stored = store.getItem(createdKey);
      if (stored !== null && isThoughtId(stored)) {
        id = Number(stored);
        onCreated(id);
      }
    }
    // The editor's Retry save clears the marker; any other save must not risk a duplicate.
    if (id === null && store?.getItem(createdKey) === "sending") throw new Error("Save failed.");
    const init = { headers: { "content-type": "application/json" }, body: JSON.stringify(draft) };
    if (id !== null) {
      // PUTs are idempotent, so their errors stay as-is and remain auto-retryable.
      await request(`/api/thoughts/${id}`, { ...init, method: "PUT" });
      return;
    }
    if (globalThis.navigator?.onLine === false) throw new TypeError("Offline");
    store?.setItem(createdKey, "sending");
    let result: Pick<Thought, "id">;
    try {
      result = await request("/api/thoughts", { ...init, method: "POST" });
    } catch (error) {
      // A 4xx or a busy 503 created nothing (the capped transaction rolled back), so the marker goes and autosave may retry the busy one;
      // any other failure may have created the thought, so it is never retried automatically.
      const failure = error as { status?: unknown; code?: unknown } | null;
      const status = failure?.status;
      if ((typeof status === "number" && status >= 400 && status <= 499) || (status === 503 && failure?.code === "busy")) {
        store?.removeItem(createdKey);
        throw error;
      }
      throw new Error("Save failed.");
    }
    if (typeof result?.id !== "number" || !Number.isSafeInteger(result.id) || result.id <= 0) throw new Error("Invalid thought ID.");
    id = result.id;
    store?.setItem(createdKey, String(id));
    onCreated(id);
  };
}

// Types are user-defined, so chip colours follow the order of the user's types: three colours, then muted.
export function typeChipClass(types: { id: number }[], typeId: number | null): string {
  const index = typeId === null ? -1 : types.findIndex((type) => type.id === typeId);
  return index >= 0 && index % 4 < 3 ? `chip-${index % 4}` : "";
}
