import type { ApiClient } from "./api";
import { isBlankEntry } from "./dashboard-stats";
import type { JournalEntry } from "./types";

export const KEPT_CHARACTERS = 2_000_000;

const writes = (init?: RequestInit) => !!init?.method && init.method.toUpperCase() !== "GET";

export type KeptReads = { api: ApiClient; peek<T>(path: string): T | undefined; empty(): void };

export function createKeptReads(options: { allowed(): boolean; limit?: number }) {
  const limit = options.limit ?? KEPT_CHARACTERS;
  const answers = new Map<string, { value: unknown; size: number }>();
  let size = 0;
  let openWrites = 0;
  let emptied = 0;
  let closed = false;
  const empty = () => { answers.clear(); size = 0; emptied++; };
  const drop = (path: string) => {
    size -= answers.get(path)?.size ?? 0;
    answers.delete(path);
  };
  const keep = (path: string, value: unknown) => {
    drop(path);
    const length = JSON.stringify(value).length;
    if (length > limit) return;
    answers.set(path, { value, size: length });
    size += length;
    for (const oldest of answers.keys()) {
      if (size <= limit) return;
      drop(oldest);
    }
  };
  return {
    empty,
    close() { closed = true; empty(); },
    size: () => size,
    peek: <T>(path: string): T | undefined => !closed && openWrites === 0 && answers.has(path) && options.allowed() ? answers.get(path)!.value as T : undefined,
    watchWrites: (api: ApiClient): ApiClient => async <T>(path: string, init?: RequestInit): Promise<T> => {
      if (!writes(init)) return api<T>(path, init);
      openWrites++;
      empty();
      try {
        return await api<T>(path, init);
      } finally {
        openWrites--;
        empty();
      }
    },
    keepAnswers: (api: ApiClient): ApiClient => async <T>(path: string, init?: RequestInit): Promise<T> => {
      const alone = openWrites === 0;
      const expected = emptied + (writes(init) ? 2 : 0);
      const value = await api<T>(path, init);
      if (alone && !closed && openWrites === 0 && emptied === expected) keep(path, value);
      return value;
    }
  };
}

export function keptDay(peek: KeptReads["peek"], date: string, isToday: boolean): JournalEntry | undefined {
  const entry = peek<JournalEntry>(`/api/journal/${date}`);
  if (!entry || !isToday || !isBlankEntry(entry.content)) return entry;
  return peek<{ hasEntries: boolean }>("/api/journal/status")?.hasEntries ? entry : undefined;
}
