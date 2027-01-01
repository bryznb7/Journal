import { API_CONTRACT, browserTimeZone } from "./api";
import { readDeviceSnapshot, saveDeviceSnapshot } from "./device-key";
import { openPlace, THOUGHT_PLACE_SCOPE, type Place } from "./place";
import type { Settings } from "./types";
import type { Vault } from "./vault";

export type SealedText = { content: string; words: number; excerpt: string };

export type BackupWish = {
  id: number; title: string; notes: string; timeframe: "custom"; category: string; progress: number;
  startsOn: string; endsOn: string; completedAt: string | null; droppedAt: string | null; createdAt: string; updatedAt: string;
};

export type SealedBackup = {
  schemaVersion: 6;
  exportedAt: string;
  settings: Settings;
  dailyEntries: ({ date: string; place: string | null; createdAt: string; updatedAt: string } & SealedText)[];
  thoughtTypes: { id: number; name: string }[];
  thoughts: ({ id: number; typeId: number | null; title: string | null; place: string | null; createdAt: string; updatedAt: string } & SealedText)[];
  wishlistItems: BackupWish[];
};

export type PlainBackup = {
  schemaVersion: 5;
  exportedAt: string;
  settings: Settings;
  dailyEntries: { date: string; content: string; place: Place | null; createdAt: string; updatedAt: string }[];
  thoughtTypes: { id: number; name: string }[];
  thoughts: { id: number; typeId: number | null; title: string | null; content: string; place: Place | null; createdAt: string; updatedAt: string }[];
  wishlistItems: BackupWish[];
};

type Cached = { etag: string; doc: SealedBackup };

export async function fetchSealedBackup(userId: number, request: typeof fetch = globalThis.fetch): Promise<Cached | { etag: null; doc: SealedBackup }> {
  const saved = await readDeviceSnapshot<Cached>(userId);
  const cached = saved?.doc ? saved : null;
  const headers = new Headers({ "X-Nowment-Contract": String(API_CONTRACT) });
  const zone = browserTimeZone();
  if (zone) headers.set("X-Nowment-Time-Zone", zone);
  if (cached) headers.set("If-None-Match", cached.etag);
  const response = await request("/api/backup", { headers, cache: "no-store" });
  if (response.status === 304 && cached) return cached;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw Object.assign(new Error(body?.error?.message ?? "Nowment could not load your journal. Try again."), { status: response.status, code: body?.error?.code ?? "" });
  }
  if (!body) throw Object.assign(new Error("Your journal did not finish downloading. Check your connection and try again."), { status: 0, code: "incomplete" });
  const etag = response.headers.get("ETag");
  if (etag) await saveDeviceSnapshot(userId, { etag, doc: body });
  return { etag, doc: body as SealedBackup };
}

export async function openBackup(vault: Vault, doc: SealedBackup): Promise<PlainBackup> {
  const [dailyEntries, thoughtTypes, thoughts, wishlistItems] = await Promise.all([
    Promise.all(doc.dailyEntries.map(async ({ date, content, place, createdAt, updatedAt }) => ({
      date, content: await vault.open("journal", content, date), place: await openPlace(vault, place, date), createdAt, updatedAt
    }))),
    Promise.all(doc.thoughtTypes.map(async ({ id, name }) => ({ id, name: await vault.open("type", name) }))),
    Promise.all(doc.thoughts.map(async ({ id, typeId, title, content, place, createdAt, updatedAt }) => ({
      id, typeId, title: title === null ? null : await vault.open("thought-title", title), content: await vault.open("thought", content),
      place: await openPlace(vault, place, THOUGHT_PLACE_SCOPE), createdAt, updatedAt
    }))),
    Promise.all(doc.wishlistItems.map(async (item) => ({
      ...item, title: await vault.open("wish-title", item.title), notes: await vault.open("wish-notes", item.notes), category: await vault.open("wish-category", item.category)
    })))
  ]);
  return { schemaVersion: 5, exportedAt: doc.exportedAt, settings: doc.settings, dailyEntries, thoughtTypes, thoughts, wishlistItems };
}

const opened = new Map<number, { vault: Vault; etag: string; plain: Promise<PlainBackup> }>();

export async function loadJournal(vault: Vault, request: typeof fetch = globalThis.fetch): Promise<PlainBackup> {
  const { etag, doc } = await fetchSealedBackup(vault.userId, request);
  const hit = opened.get(vault.userId);
  if (etag && hit && hit.vault === vault && hit.etag === etag) return hit.plain;
  const plain = openBackup(vault, doc);
  if (etag) opened.set(vault.userId, { vault, etag, plain });
  plain.catch(() => opened.delete(vault.userId));
  return plain;
}

export function forgetOpenedJournal(userId: number) {
  opened.delete(userId);
}
