import type { ApiClient } from "./api";
import { aad, countWords, DecryptError, excerptOf, isEnvelope, open, openFile, seal, sealFile, type Field } from "./crypto";
import { openPlace, sealPlace, THOUGHT_PLACE_SCOPE, type Place } from "./place";
import type { BackupDocument, Dashboard, JournalEntry, JournalVersionPreview, JournalVersionText, MemoryItem, Thought, ThoughtType, WishlistItem } from "./types";

export type Vault = {
  userId: number;
  seal(field: Field, text: string, scope?: string): Promise<string>;
  open(field: Field, value: string, scope?: string): Promise<string>;
  sealFile(field: Field, bytes: Uint8Array, scope?: string): Promise<Uint8Array>;
  openFile(field: Field, bytes: Uint8Array, scope?: string): Promise<Uint8Array>;
};

export const UNCATEGORIZED = "Uncategorized";

export function createVault(key: CryptoKey, userId: number): Vault {
  return {
    userId,
    seal: (field, text, scope) => seal(key, aad(userId, field, scope), text),
    open: (field, value, scope) => {
      if (value === "") return Promise.resolve("");
      if (!isEnvelope(value)) return Promise.reject(new DecryptError());
      return open(key, aad(userId, field, scope), value);
    },
    sealFile: (field, bytes, scope) => sealFile(key, aad(userId, field, scope), bytes),
    openFile: (field, bytes, scope) => openFile(key, aad(userId, field, scope), bytes)
  };
}

export type SealedDay = { content: string; excerpt: string; words: number };

export async function sealDay(vault: Vault, date: string, content: string): Promise<SealedDay> {
  const [sealed, excerpt] = await Promise.all([vault.seal("journal", content, date), vault.seal("journal-excerpt", excerptOf(content), date)]);
  return { content: sealed, excerpt, words: countWords(content) };
}

export const thoughtWords = (title: string | null, content: string) => countWords(`${title ?? ""} ${content}`);

export async function sealThought(vault: Vault, title: string | null, content: string) {
  const named = title ? title : null;
  const [sealedTitle, sealedContent, excerpt] = await Promise.all([
    named === null ? null : vault.seal("thought-title", named),
    vault.seal("thought", content),
    vault.seal("thought-excerpt", excerptOf(content))
  ]);
  return { title: sealedTitle, content: sealedContent, excerpt, words: thoughtWords(named, content) };
}

export const openTypeName = (vault: Vault, name: string) => name === UNCATEGORIZED ? Promise.resolve(name) : vault.open("type", name);

export async function openEntry<T extends { date: string; content: string; place?: unknown }>(vault: Vault, entry: T): Promise<T> {
  const [content, place] = await Promise.all([vault.open("journal", entry.content, entry.date), "place" in entry ? openPlace(vault, entry.place, entry.date) : undefined]);
  return { ...entry, content, ...("place" in entry ? { place } : {}) };
}

export async function openThought(vault: Vault, thought: Thought): Promise<Thought> {
  const [title, content, typeName, place] = await Promise.all([
    thought.title === null ? null : vault.open("thought-title", thought.title),
    vault.open("thought", thought.content),
    openTypeName(vault, thought.typeName),
    "place" in thought ? openPlace(vault, thought.place, THOUGHT_PLACE_SCOPE) : undefined
  ]);
  return { ...thought, title, content, typeName, ...("place" in thought ? { place } : {}) };
}

export async function openType(vault: Vault, type: ThoughtType): Promise<ThoughtType> {
  return { ...type, name: await vault.open("type", type.name) };
}

export async function openWish(vault: Vault, item: WishlistItem): Promise<WishlistItem> {
  const [title, notes, category] = await Promise.all([vault.open("wish-title", item.title), vault.open("wish-notes", item.notes), vault.open("wish-category", item.category)]);
  return { ...item, title, notes, category };
}

export async function sealWish<T extends { title?: string; notes?: string; category?: string }>(vault: Vault, payload: T): Promise<T> {
  const [title, notes, category] = await Promise.all([
    payload.title === undefined ? undefined : vault.seal("wish-title", payload.title),
    payload.notes === undefined || payload.notes === "" ? payload.notes : vault.seal("wish-notes", payload.notes),
    payload.category === undefined ? undefined : vault.seal("wish-category", payload.category)
  ]);
  return { ...payload, ...(title === undefined ? {} : { title }), ...(notes === undefined ? {} : { notes }), ...(category === undefined ? {} : { category }) };
}

export async function openMemory(vault: Vault, item: MemoryItem): Promise<MemoryItem> {
  if (item.kind === "journal") return { ...item, excerpt: await vault.open("journal-excerpt", item.excerpt, item.date) };
  const [title, excerpt, typeName] = await Promise.all([
    item.title === null ? null : vault.open("thought-title", item.title),
    vault.open("thought-excerpt", item.excerpt),
    openTypeName(vault, item.typeName)
  ]);
  return { ...item, title, excerpt, typeName };
}

const all = <T>(values: T[], each: (value: T) => Promise<T>) => Promise.all(values.map(each));

const DAY = "(\\d{4}-\\d{2}-\\d{2})";
const routes: { pattern: RegExp; request?: (vault: Vault, body: Record<string, unknown>, match: RegExpMatchArray) => Promise<unknown>; response?: (vault: Vault, value: unknown, match: RegExpMatchArray) => Promise<unknown> }[] = [
  {
    pattern: new RegExp(`^/api/journal/${DAY}$`),
    request: async (vault, body, match) => ({ ...body, ...(await sealDay(vault, match[1], String(body.content ?? ""))) }),
    response: (vault, value) => openEntry(vault, value as JournalEntry)
  },
  {
    pattern: new RegExp(`^/api/journal/${DAY}/place$`),
    request: async (vault, body, match) => ({ place: await sealPlace(vault, (body.place ?? null) as Place | null, match[1]) }),
    response: async (vault, value, match) => ({ place: await openPlace(vault, (value as { place: unknown }).place, match[1]) })
  },
  {
    pattern: /^\/api\/thoughts\/\d+\/place$/,
    request: async (vault, body) => ({ place: await sealPlace(vault, (body.place ?? null) as Place | null, THOUGHT_PLACE_SCOPE) }),
    response: async (vault, value) => ({ place: await openPlace(vault, (value as { place: unknown }).place, THOUGHT_PLACE_SCOPE) })
  },
  {
    pattern: new RegExp(`^/api/journal/versions/${DAY}/previews$`),
    response: (vault, value, match) => all(value as JournalVersionPreview[], async (preview) => ({ ...preview, excerpt: await vault.open("journal-excerpt", preview.excerpt, match[1]) }))
  },
  {
    pattern: new RegExp(`^/api/journal/versions/${DAY}/\\d+$`),
    response: async (vault, value, match) => ({ ...(value as JournalVersionText), content: await vault.open("journal", (value as JournalVersionText).content, match[1]) })
  },
  {
    pattern: /^\/api\/thoughts(\/\d+)?$/,
    request: async (vault, body) => ({ ...body, ...(await sealThought(vault, (body.title as string | null) ?? null, String(body.content ?? ""))) }),
    response: (vault, value) => Array.isArray(value) ? all(value as Thought[], (thought) => openThought(vault, thought)) : value ? openThought(vault, value as Thought) : Promise.resolve(value)
  },
  {
    pattern: /^\/api\/thought-types(\/\d+)?$/,
    request: async (vault, body) => ({ ...body, name: await vault.seal("type", String(body.name ?? "")) }),
    response: (vault, value) => Array.isArray(value) ? all(value as ThoughtType[], (type) => openType(vault, type)) : value ? openType(vault, value as ThoughtType) : Promise.resolve(value)
  },
  {
    pattern: /^\/api\/wishlist(\/\d+)?$/,
    request: (vault, body) => sealWish(vault, body),
    response: (vault, value) => Array.isArray(value) ? all(value as WishlistItem[], (item) => openWish(vault, item)) : value ? openWish(vault, value as WishlistItem) : Promise.resolve(value)
  },
  {
    pattern: /^\/api\/dashboard$/,
    response: async (vault, value) => ({ ...(value as Dashboard), recentThoughts: await all((value as Dashboard).recentThoughts, (thought) => openThought(vault, thought)) })
  },
  {
    pattern: /^\/api\/backup$/,
    response: async (vault, value) => ({ ...(value as BackupDocument), dailyEntries: await all((value as BackupDocument).dailyEntries, (entry) => openEntry(vault, entry)) })
  },
  {
    pattern: /^\/api\/memories(\/on-this-day)?$/,
    response: async (vault, value) => ({ ...(value as { items: MemoryItem[] }), items: await all((value as { items: MemoryItem[] }).items, (item) => openMemory(vault, item)) })
  }
];

export function createSealedApi(api: ApiClient, vault: Vault): ApiClient {
  return async <T>(path: string, init?: RequestInit): Promise<T> => {
    const pathname = new URL(path, "http://dearo.invalid").pathname;
    const route = routes.find((candidate) => candidate.pattern.test(pathname));
    const match = route ? pathname.match(route.pattern)! : null;
    let next = init;
    if (route?.request && typeof init?.body === "string" && init.body) {
      next = { ...init, body: JSON.stringify(await route.request(vault, JSON.parse(init.body) as Record<string, unknown>, match!)) };
    }
    const value = await api<unknown>(path, next);
    if (!route?.response || value === null || value === undefined) return value as T;
    return await route.response(vault, value, match!) as T;
  };
}
