import { API_CONTRACT, browserTimeZone } from "./api";
import { readDeviceSnapshot, saveDeviceSnapshot } from "./device-key";
import { openPlace, THOUGHT_PLACE_SCOPE, type Place } from "./place";
import { applyChanges, isSealedBackup, newestChange, rowHashes, rowMark, type BackupList } from "./snapshot-changes";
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
type Fetched = Cached | { etag: null; doc: SealedBackup };
type Failure = { error?: { message?: string; code?: string } } | null;

const CHANGES_ROUTE = "/api/backup/changes";
const BUSY = [429, 503];

async function readDocument(response: Response): Promise<unknown> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as Failure)?.error;
    throw Object.assign(new Error(error?.message ?? "Nowment could not load your journal. Try again."), { status: response.status, code: error?.code ?? "" });
  }
  if (!body) throw Object.assign(new Error("Your journal did not finish downloading. Check your connection and try again."), { status: 0, code: "incomplete" });
  return body;
}

async function fetchChanges(saved: Cached, headers: Headers, request: typeof fetch): Promise<Cached | null> {
  headers.set("Content-Type", "application/json");
  const response = await request(CHANGES_ROUTE, { method: "POST", headers, cache: "no-store", body: JSON.stringify({ rows: rowHashes(saved.doc) }) });
  if (!response.ok && !BUSY.includes(response.status)) return null;
  const doc = await applyChanges(saved.doc, await readDocument(response));
  const etag = response.headers.get("ETag");
  return doc && etag ? { etag, doc } : null;
}

async function refresh(userId: number, saved: Fetched | null, request: typeof fetch): Promise<Fetched> {
  const headers = new Headers({ "X-Nowment-Contract": String(API_CONTRACT) });
  const zone = browserTimeZone();
  if (zone) headers.set("X-Nowment-Time-Zone", zone);
  const full = new Headers(headers);
  if (saved?.etag && isSealedBackup(saved.doc)) {
    const check = new Headers(headers);
    check.set("If-None-Match", saved.etag);
    const { status } = await request(`${CHANGES_ROUTE}?newest=${encodeURIComponent(newestChange(saved.doc))}`, { headers: check, cache: "no-store" });
    if (status === 304) return saved;
    if (status === 204) {
      const changed = await fetchChanges(saved, headers, request);
      if (changed) {
        await saveDeviceSnapshot(userId, changed);
        return changed;
      }
    } else full.set("If-None-Match", saved.etag);
  }
  const response = await request("/api/backup", { headers: full, cache: "no-store" });
  if (response.status === 304 && saved) return saved;
  const doc = await readDocument(response) as SealedBackup;
  const etag = response.headers.get("ETag");
  if (!etag) return { etag: null, doc };
  const fetched = { etag, doc };
  await saveDeviceSnapshot(userId, fetched);
  return fetched;
}

const running = new Map<number, Promise<Fetched>>();

export function fetchSealedBackup(userId: number, request: typeof fetch = globalThis.fetch): Promise<Fetched> {
  const earlier = running.get(userId)?.catch(() => null) ?? Promise.resolve(null);
  const current = earlier
    .then((fetched) => fetched ?? readDeviceSnapshot<Cached>(userId))
    .then((saved) => refresh(userId, saved, request))
    .finally(() => { if (running.get(userId) === current) running.delete(userId); });
  running.set(userId, current);
  return current;
}

type OpenedRows = Map<string, Promise<unknown>>;

export async function openBackup(vault: Vault, doc: SealedBackup, known?: OpenedRows, kept?: OpenedRows): Promise<PlainBackup> {
  const open = <Sealed extends object, Plain>(list: BackupList, rows: Sealed[], openRow: (row: Sealed) => Promise<Plain>) => Promise.all(rows.map((row) => {
    const mark = rowMark(list, row);
    const plain = known?.get(mark) as Promise<Plain> | undefined ?? openRow(row);
    kept?.set(mark, plain);
    return plain;
  }));
  const [dailyEntries, thoughtTypes, thoughts, wishlistItems] = await Promise.all([
    open("dailyEntries", doc.dailyEntries, async ({ date, content, place, createdAt, updatedAt }) => ({
      date, content: await vault.open("journal", content, date), place: await openPlace(vault, place, date), createdAt, updatedAt
    })),
    open("thoughtTypes", doc.thoughtTypes, async ({ id, name }) => ({ id, name: await vault.open("type", name) })),
    open("thoughts", doc.thoughts, async ({ id, typeId, title, content, place, createdAt, updatedAt }) => ({
      id, typeId, title: title === null ? null : await vault.open("thought-title", title), content: await vault.open("thought", content),
      place: await openPlace(vault, place, THOUGHT_PLACE_SCOPE), createdAt, updatedAt
    })),
    open("wishlistItems", doc.wishlistItems, async (item) => ({
      ...item, title: await vault.open("wish-title", item.title), notes: await vault.open("wish-notes", item.notes), category: await vault.open("wish-category", item.category)
    }))
  ]);
  return { schemaVersion: 5, exportedAt: doc.exportedAt, settings: doc.settings, dailyEntries, thoughtTypes, thoughts, wishlistItems };
}

const opened = new Map<number, { vault: Vault; etag: string; exportedAt: string; rows: OpenedRows; plain: Promise<PlainBackup> }>();

export async function loadJournal(vault: Vault, request: typeof fetch = globalThis.fetch): Promise<PlainBackup> {
  const { etag, doc } = await fetchSealedBackup(vault.userId, request);
  const last = opened.get(vault.userId);
  const hit = last?.vault === vault ? last : null;
  if (hit && hit.etag === etag && hit.exportedAt === doc.exportedAt) return hit.plain;
  const rows: OpenedRows = new Map();
  const plain = openBackup(vault, doc, hit?.rows, rows);
  if (etag) opened.set(vault.userId, { vault, etag, exportedAt: doc.exportedAt, rows, plain });
  plain.catch(() => opened.delete(vault.userId));
  return plain;
}

export function forgetOpenedJournal(userId: number) {
  opened.delete(userId);
}
