import { countWords, excerptOf } from "./crypto";
import { MAX_DAY_BYTES, saveBodyBytes } from "./journal-import";
import type { ImportConflict, ImportEntry, ImportPlan, ImportPolicy, ImportPreview, ImportResult } from "./types";
import { sealDay, type Vault } from "./vault";

export type ImportAction = "create" | "merge" | "replace";
export type ImportWrite = { date: string; action: ImportAction; content: string };
export type ImportRoom = { bytes: number; used: number; cap: number };
export type ImportCounts = { created: number; merged: number; replaced: number };

export const MAX_WRITE_DAYS = 5000;
export const MAX_WRITE_BYTES = 48 * 1024 * 1024;

const ROW_BYTES = 256;
const ENVELOPE_OVERHEAD = 28;
const encoder = new TextEncoder();
const blankEdges = /^[\s\u0085﻿]+|[\s\u0085﻿]+$/g;
const trimBlank = (text: string) => text.replace(blankEdges, "");
const trimEnd = (text: string) => text.replace(/[\s\u0085﻿]+$/, "");
const trimStart = (text: string) => text.replace(/^[\s\u0085﻿]+/, "");

export const envelopeBytes = (text: string) => 3 + Math.ceil(((ENVELOPE_OVERHEAD + encoder.encode(text).length) * 4) / 3);
export const storedBytes = (text: string) => envelopeBytes(text) + envelopeBytes(excerptOf(text));

export function classify(stored: Map<string, string>, entries: ImportEntry[], policy: ImportPolicy, sizeOf = storedBytes): { result: ImportResult; writes: ImportWrite[]; bytes: number } {
  const result: ImportResult = { created: 0, merged: 0, replaced: 0, skipped: 0, identical: 0, tooLong: [] };
  const writes: ImportWrite[] = [];
  let bytes = 0;
  const write = (date: string, action: ImportAction, content: string) => {
    writes.push({ date, action, content });
    const old = stored.get(date);
    const size = sizeOf(content);
    bytes += old === undefined ? size + ROW_BYTES : size - sizeOf(old);
    if (old !== undefined && countWords(old) > 0) bytes += sizeOf(old) + ROW_BYTES;
  };
  for (const entry of entries) {
    const old = stored.get(entry.date) ?? "";
    const kept = trimBlank(old);
    const imported = trimBlank(entry.content);
    if (kept === "") { result.created++; write(entry.date, "create", entry.content); }
    else if (kept === imported) result.identical++;
    else if (policy === "skip") result.skipped++;
    else if (policy === "replace") { result.replaced++; write(entry.date, "replace", entry.content); }
    else if (kept.includes(imported)) result.identical++;
    else if (imported.includes(kept)) { result.merged++; write(entry.date, "merge", entry.content); }
    else {
      const joined = `${trimEnd(old)}\n\n${trimStart(entry.content)}`;
      if (saveBodyBytes(joined) > MAX_DAY_BYTES) { result.tooLong.push(entry.date); continue; }
      result.merged++;
      write(entry.date, "merge", joined);
    }
  }
  result.tooLong.sort();
  return { result, writes, bytes };
}

export function previewImport(stored: Map<string, string>, entries: ImportEntry[], room: Pick<ImportRoom, "used" | "cap">): ImportPreview {
  const sizes = new Map<string, number>();
  const sizeOf = (text: string) => {
    const size = sizes.get(text) ?? storedBytes(text);
    sizes.set(text, size);
    return size;
  };
  const plan = (policy: ImportPolicy): ImportPlan => {
    const { result, bytes } = classify(stored, entries, policy, sizeOf);
    return { ...result, bytes };
  };
  const conflicts: ImportConflict[] = [];
  for (const entry of entries) {
    const kept = trimBlank(stored.get(entry.date) ?? "");
    if (kept === "" || kept === trimBlank(entry.content)) continue;
    conflicts.push({ date: entry.date, existingWords: countWords(kept), importedWords: countWords(entry.content) });
  }
  return { skip: plan("skip"), merge: plan("merge"), replace: plan("replace"), conflicts, used: room.used, cap: room.cap };
}

export function writeBatches(writes: ImportWrite[], maxDays = MAX_WRITE_DAYS, maxBytes = MAX_WRITE_BYTES): ImportWrite[][] {
  const batches: ImportWrite[][] = [];
  let batch: ImportWrite[] = [];
  let size = 0;
  for (const item of writes) {
    const bytes = storedBytes(item.content) + 100;
    if (batch.length > 0 && (batch.length >= maxDays || size + bytes > maxBytes)) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    size += bytes;
    batch.push(item);
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

export async function importBody(vault: Vault, writes: ImportWrite[], dryRun: boolean): Promise<string> {
  const entries = await Promise.all(writes.map(async ({ date, action, content }) => ({ date, action, ...(await sealDay(vault, date, content)) })));
  return JSON.stringify({ entries, dryRun });
}

export function journalDays(days: { date: string; content: string }[]): Map<string, string> {
  return new Map(days.map((day) => [day.date, day.content]));
}
