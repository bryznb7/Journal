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

export function thoughtDraftText(draft: ThoughtDraft): string {
  return [draft.title, draft.content].filter(Boolean).join("\n\n");
}

export function createThoughtSave<T extends Pick<Thought, "id">>(request: (path: string, init: RequestInit) => Promise<T>, initialId: number | null, draftKey?: string, storage?: DraftStorage) {
  let id = initialId;
  let created = false;
  return async (value: string): Promise<{ thought: T; created: boolean }> => {
    const draft = parseThoughtDraft(value);
    const store = draftKey ? storage ?? localStorage : null;
    const createdKey = `${draftKey}:created`;
    if (id === null && store) {
      const stored = store.getItem(createdKey);
      if (stored !== null && isThoughtId(stored)) {
        id = Number(stored);
        created = true;
      }
    }
    if (id === null && store?.getItem(createdKey) === "sending") throw new Error("Save failed.");
    const init = { headers: { "content-type": "application/json" }, body: JSON.stringify(draft) };
    if (id !== null) {
      const thought = await request(`/api/thoughts/${id}`, { ...init, method: "PUT" });
      const justCreated = created;
      created = false;
      return { thought, created: justCreated };
    }
    if (globalThis.navigator?.onLine === false) throw new TypeError("Offline");
    store?.setItem(createdKey, "sending");
    let result: T;
    try {
      result = await request("/api/thoughts", { ...init, method: "POST" });
    } catch (error) {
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
    return { thought: result, created: true };
  };
}

export function typeChipClass(types: { id: number }[], typeId: number | null): string {
  const index = typeId === null ? -1 : types.findIndex((type) => type.id === typeId);
  return index >= 0 && index % 4 < 3 ? `chip-${index % 4}` : "";
}

type DeleteRun =(leaving: boolean) => Promise<void>;

export function createDeleteQueue(schedule: (run: () => void, delay: number) => number, clear: (timer: number) => void, delay = 6000) {
  type Snapshot = { pending: number | null; undoable: boolean; deleted: readonly number[] };
  let snapshot: Snapshot = { pending: null, undoable: false, deleted: [] };
  let current: { id: number; timer: number; run: DeleteRun } | null = null;
  const listeners = new Set<() => void>();
  const set = (next: Snapshot) => { snapshot = next; for (const listener of listeners) listener(); };
  const commit = (entry: { id: number; run: DeleteRun }, leaving: boolean) => entry.run(leaving).then(
    () => set({ ...snapshot, pending: snapshot.pending === entry.id ? null : snapshot.pending, deleted: [...snapshot.deleted, entry.id] }),
    () => set({ ...snapshot, pending: snapshot.pending === entry.id ? null : snapshot.pending })
  );
  return {
    schedule(id: number, run: DeleteRun) {
      if (current) { clear(current.timer); void commit(current, false); current = null; }
      const entry = { id, run, timer: 0 };
      entry.timer = schedule(() => {
        if (current === entry) { current = null; set({ ...snapshot, undoable: false }); }
        void commit(entry, false);
      }, delay);
      current = entry;
      set({ ...snapshot, pending: id, undoable: true });
    },
    undo() {
      if (!current) return null;
      const id = current.id;
      clear(current.timer);
      current = null;
      set({ ...snapshot, pending: null, undoable: false });
      return id;
    },
    flush(): Promise<void> {
      if (!current) return Promise.resolve();
      const entry = current;
      clear(entry.timer);
      current = null;
      set({ ...snapshot, undoable: false });
      return commit(entry, true);
    },
    snapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
  };
}

export const thoughtDeletes = createDeleteQueue((run, delay) => window.setTimeout(run, delay), (timer) => window.clearTimeout(timer));

type LeaveTarget = Pick<Window, "addEventListener" | "removeEventListener">;
type LeaveDocument = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

export function flushOnLeave(win: LeaveTarget, doc: LeaveDocument, flush: () => unknown): () => void {
  const leave = () => { void flush(); };
  const hidden = () => { if (doc.visibilityState === "hidden") void flush(); };
  win.addEventListener("pagehide", leave);
  doc.addEventListener("visibilitychange", hidden);
  return () => {
    win.removeEventListener("pagehide", leave);
    doc.removeEventListener("visibilitychange", hidden);
  };
}
