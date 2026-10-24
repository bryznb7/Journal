import type { Thought } from "./types";

export type ThoughtDraft = Pick<Thought, "typeId" | "title" | "content">;
const createdDrafts = new Map<string, number>();

export function forgetThoughtCreate(draftKey: string): void { createdDrafts.delete(draftKey); }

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

export function createThoughtSave(request: (path: string, init: RequestInit) => Promise<Pick<Thought, "id">>, initialId: number | null, onCreated: (id: number) => void, draftKey?: string) {
  let id = initialId;
  return async (value: string): Promise<void> => {
    const draft = parseThoughtDraft(value);
    if (id === null && draftKey && createdDrafts.has(draftKey)) {
      id = createdDrafts.get(draftKey)!;
      onCreated(id);
    }
    const created = id === null;
    const result = await request(created ? "/api/thoughts" : `/api/thoughts/${id}`, {
      method: created ? "POST" : "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draft)
    });
    if (created) {
      if (typeof result?.id !== "number" || !Number.isSafeInteger(result.id) || result.id <= 0) throw new Error("Invalid thought ID.");
      id = result.id;
      if (draftKey) createdDrafts.set(draftKey, id);
      onCreated(id);
    }
  };
}

// Types are user-defined, so chip colours follow the order of the user's types: three colours, then muted.
export function typeChipClass(types: { id: number }[], typeId: number | null): string {
  const index = typeId === null ? -1 : types.findIndex((type) => type.id === typeId);
  return index >= 0 && index % 4 < 3 ? `chip-${index % 4}` : "";
}
