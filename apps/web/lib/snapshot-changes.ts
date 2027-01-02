import { ENVELOPE_PREFIX } from "./crypto";
import { toBase64url } from "./passkeys";
import type { SealedBackup } from "./snapshot";

const LISTS = ["dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"] as const;
const MARKED_ENVELOPE_CHARS = ENVELOPE_PREFIX.length + 16;

export type BackupList = typeof LISTS[number];
type Row = { date: string } | { id: number };
type Listed = { list: BackupList; row: Row };
type Changes = SealedBackup & { removed: number[]; digest: string };

const marks = new WeakMap<object, string>();

export function rowMark(list: BackupList, row: object): string {
  const known = marks.get(row);
  if (known !== undefined) return known;
  let mark = `${list}\0`;
  for (const value of Object.values(row)) {
    if (value !== null) mark += `+${typeof value === "string" && value.startsWith(ENVELOPE_PREFIX) ? value.slice(0, MARKED_ENVELOPE_CHARS) : value}`;
    mark += "\0";
  }
  mark += "\n";
  marks.set(row, mark);
  return mark;
}

function rowHash(mark: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < mark.length; index++) hash = Math.imul(hash ^ mark.charCodeAt(index), 0x01000193);
  return hash;
}

const listed = (doc: SealedBackup): Listed[] => LISTS.flatMap((list) => doc[list].map((row) => ({ list, row })));
const keyOf = (row: Row) => "date" in row ? row.date : row.id;
const order = (a: Row, b: Row) => keyOf(a) < keyOf(b) ? -1 : 1;

export function rowHashes(doc: SealedBackup): string {
  const rows = listed(doc);
  const bytes = new DataView(new ArrayBuffer(rows.length * 4));
  rows.forEach(({ list, row }, index) => bytes.setInt32(index * 4, rowHash(rowMark(list, row))));
  return toBase64url(bytes);
}

async function digestOf(doc: SealedBackup): Promise<string> {
  const text = listed(doc).map(({ list, row }) => rowMark(list, row)).join("");
  return toBase64url(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export function newestChange(doc: SealedBackup): string {
  return [doc.dailyEntries, doc.thoughts, doc.wishlistItems].flat().reduce((newest, { updatedAt }) => updatedAt > newest ? updatedAt : newest, "");
}

export function isSealedBackup(value: unknown): value is SealedBackup {
  const body = value as Partial<SealedBackup> | null | undefined;
  return body?.schemaVersion === 6 && LISTS.every((list) => Array.isArray(body[list]));
}

function isChanges(value: unknown): value is Changes {
  return isSealedBackup(value) && "digest" in value && "removed" in value && Array.isArray(value.removed);
}

export async function applyChanges(saved: SealedBackup, body: unknown): Promise<SealedBackup | null> {
  if (!isChanges(body)) return null;
  const { removed, digest, ...changes } = body;
  const gone = new Set(removed);
  const kept = listed(saved).filter((_, index) => !gone.has(index));
  const merged = { ...changes };
  for (const list of LISTS) {
    const rows: Row[] = [...kept.filter((entry) => entry.list === list).map((entry) => entry.row), ...changes[list]];
    Object.assign(merged, { [list]: rows.sort(order) });
  }
  return await digestOf(merged) === digest ? merged : null;
}
