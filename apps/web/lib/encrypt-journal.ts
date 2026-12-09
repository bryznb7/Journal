import type { ApiClient } from "./api";
import { sealDay, sealThought, type Vault } from "./vault";

export const KINDS = ["types", "wishlist", "thoughts", "entries", "versions"] as const;
export type Kind = typeof KINDS[number];

export type EntryRow = { date: string; content: string; updatedAt: string };
export type VersionRow = { id: number; date: string; content: string };
export type ThoughtRow = { id: number; title: string | null; content: string; updatedAt: string };
export type TypeRow = { id: number; name: string };
export type WishRow = { id: number; title: string; notes: string; category: string; updatedAt: string };
type Row = EntryRow | VersionRow | ThoughtRow | TypeRow | WishRow;

export type PlainPage = { kind: Kind; rows: Row[] | null; after: string | null; left: number; total: number };

export type Progress = { done: number; total: number };

export async function sealRows(vault: Vault, kind: Kind, rows: Row[]): Promise<object[]> {
  return Promise.all(rows.map(async (row): Promise<object> => {
    switch (kind) {
      case "entries": {
        const entry = row as EntryRow;
        return { date: entry.date, updatedAt: entry.updatedAt, ...(await sealDay(vault, entry.date, entry.content)) };
      }
      case "versions": {
        const version = row as VersionRow;
        return { id: version.id, ...(await sealDay(vault, version.date, version.content)) };
      }
      case "thoughts": {
        const thought = row as ThoughtRow;
        const sealed = await sealThought(vault, thought.title, thought.content);
        return { id: thought.id, updatedAt: thought.updatedAt, ...sealed };
      }
      case "types": {
        const type = row as TypeRow;
        return { id: type.id, name: await vault.seal("type", type.name) };
      }
      case "wishlist": {
        const wish = row as WishRow;
        const [title, notes, category] = await Promise.all([
          vault.seal("wish-title", wish.title),
          wish.notes === "" ? "" : vault.seal("wish-notes", wish.notes),
          vault.seal("wish-category", wish.category)
        ]);
        return { id: wish.id, updatedAt: wish.updatedAt, title, notes, category };
      }
    }
  }));
}

export async function encryptJournal(api: ApiClient, vault: Vault, onProgress: (progress: Progress) => void, signal?: AbortSignal): Promise<void> {
  for (let round = 0; round < 3; round++) {
    for (const kind of KINDS) {
      let after = "";
      for (;;) {
        signal?.throwIfAborted();
        const page = await api<PlainPage>(`/api/encryption/plain?kind=${kind}&after=${encodeURIComponent(after)}`, { signal });
        onProgress({ done: page.total - page.left, total: page.total });
        const rows = page.rows ?? [];
        if (rows.length === 0 || page.after === null) break;
        await api("/api/encryption/rows", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, rows: await sealRows(vault, kind, rows) }), signal });
        after = page.after;
      }
    }
    try {
      await api("/api/encryption/finish", { method: "POST", signal });
      return;
    } catch (failure) {
      if ((failure as { code?: string }).code !== "plain_rows_left" || round === 2) throw failure;
    }
  }
}
