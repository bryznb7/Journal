import { addDays } from "./activity";
import type { ApiClient } from "./api";
import type { BackupWish, PlainBackup, SealedBackup } from "./snapshot";
import { PlaceError, placeMessages, readPlace, sealPlace, THOUGHT_PLACE_SCOPE, type Place } from "./place";
import type { BackupDocument, RestoreCounts, Settings } from "./types";
import { sealDay, sealThought, type Vault } from "./vault";

export const MAX_DAY_BYTES = 2 * 1024 * 1024 - 1024;

export function backupPreview(value: unknown): RestoreCounts {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Backup file must include all four data arrays.");
  const backup = value as Record<string, unknown>;
  if (!["dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"].every((key) => Array.isArray(backup[key]))) {
    throw new Error("Backup file must include all four data arrays.");
  }
  return {
    dailyEntries: (backup.dailyEntries as unknown[]).length,
    thoughtTypes: (backup.thoughtTypes as unknown[]).length,
    thoughts: (backup.thoughts as unknown[]).length,
    wishlistItems: (backup.wishlistItems as unknown[]).length
  };
}

export async function loadMarkdownDocument(api: ApiClient, signal?: AbortSignal, range?: { from: string; to: string }): Promise<{ doc: BackupDocument } | { error: string }> {
  try {
    return { doc: await api<BackupDocument>(`/api/backup?markdown=1${range ? `&from=${range.from}&to=${range.to}` : ""}`, signal ? { signal } : undefined) };
  } catch (cause) {
    return { error: (cause as Error | null)?.message || "Unable to load entries." };
  }
}

export class BackupError extends Error {}

type Item = Record<string, unknown>;

const fail = (message: string): never => { throw new BackupError(message); };
const blank = /^[\s\u0085﻿]+|[\s\u0085﻿]+$/g;
const trimBlank = (value: string) => value.replace(blank, "");
const chars = (value: string) => Array.from(value).length;
const bytes = (value: string) => new TextEncoder().encode(value).length;
const isObject = (value: unknown): value is Item => !!value && typeof value === "object" && !Array.isArray(value);

function text(value: unknown, limit: number, message: string): string {
  if (typeof value !== "string" || value.includes("\0") || chars(value) > limit) fail(message);
  return value as string;
}

function day(value: unknown, message: string): string {
  if (typeof value !== "string" || value.includes("\0") || bytes(value) > MAX_DAY_BYTES) fail(message);
  return value as string;
}

function placeOf(version: number, item: Item): Place | null {
  if (version < 5) return null;
  if (!("place" in item)) return fail(placeMessages.invalid);
  try {
    return readPlace(item.place);
  } catch (cause) {
    if (cause instanceof PlaceError) return fail(placeMessages.invalid);
    throw cause;
  }
}

function presetEnd(timeframe: string, startsOn: string): string | null {
  if (timeframe === "day") return startsOn;
  if (timeframe === "week") return addDays(startsOn, 6);
  if (timeframe === "year") return addDays(`${Number(startsOn.slice(0, 4)) + 1}${startsOn.slice(4)}`, -1);
  return null;
}

function settingsOf(version: number, value: unknown): Settings {
  if (version === 1) return { appearanceMode: "system", accentColor: "green", birthDate: null };
  if (!isObject(value)) return fail("Backup contains invalid settings.");
  return { appearanceMode: value.appearanceMode, accentColor: value.accentColor, birthDate: version >= 3 ? value.birthDate : null } as Settings;
}

function wishOf(item: unknown, legacy: boolean): BackupWish {
  if (!isObject(item)) return fail("Backup contains an invalid goal.");
  const timeframe = item.timeframe;
  const startsOn = item.startsOn;
  const endsOn = item.endsOn;
  if (typeof timeframe !== "string" || !["day", "week", "year", "custom"].includes(timeframe) || typeof startsOn !== "string" || typeof endsOn !== "string") {
    return fail("Backup contains an invalid goal.");
  }
  if (timeframe !== "custom" && /^\d{4}-\d{2}-\d{2}$/.test(startsOn) && presetEnd(timeframe, startsOn) !== endsOn) fail("Backup contains an invalid goal.");
  const title = text(item.title, 200, "Backup contains an invalid goal.");
  if (trimBlank(title) === "") fail("Backup contains an invalid goal.");
  const notes = day(item.notes, "Backup contains an invalid goal.");
  const category = legacy ? "Uncategorized" : trimBlank(text(item.category, 50, "Backup contains an invalid goal."));
  if (category === "") fail("Backup contains an invalid goal.");
  const completedAt = (item.completedAt ?? null) as string | null;
  return {
    id: item.id as number, title, notes, timeframe: "custom", category,
    progress: legacy ? (completedAt === null ? 0 : 100) : item.progress as number,
    startsOn, endsOn, completedAt, droppedAt: legacy ? null : (item.droppedAt ?? null) as string | null,
    createdAt: item.createdAt as string, updatedAt: item.updatedAt as string
  };
}

export function readPlainBackup(value: unknown): PlainBackup {
  if (!isObject(value)) return fail("Unsupported backup schema.");
  const version = value.schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1 || version > 5) return fail("Unsupported backup schema.");
  const keys = ["schemaVersion", "exportedAt", "dailyEntries", "thoughtTypes", "thoughts", "wishlistItems", ...(version === 1 ? [] : ["settings"])];
  if (Object.keys(value).length !== keys.length || !keys.every((key) => key in value)) fail("Unsupported backup schema.");
  for (const key of ["dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"]) if (!Array.isArray(value[key])) fail("Backup contains invalid data arrays.");
  const names = new Set<string>();
  const thoughtTypes = (value.thoughtTypes as unknown[]).map((type) => {
    if (!isObject(type)) return fail("Backup contains an invalid thought type.");
    const name = text(type.name, 50, "Backup contains duplicate or invalid thought types.");
    const key = name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
    if (name === "" || name !== trimBlank(name) || names.has(key)) fail("Backup contains duplicate or invalid thought types.");
    names.add(key);
    return { id: type.id as number, name };
  });
  return {
    schemaVersion: 5,
    exportedAt: value.exportedAt as string,
    settings: settingsOf(version, value.settings),
    dailyEntries: (value.dailyEntries as unknown[]).map((entry) => {
      if (!isObject(entry)) return fail("Backup contains an invalid daily entry.");
      return { date: entry.date as string, content: day(entry.content, "Backup contains a day that is too long or invalid."), place: placeOf(version, entry), createdAt: entry.createdAt as string, updatedAt: entry.updatedAt as string };
    }),
    thoughtTypes,
    thoughts: (value.thoughts as unknown[]).map((thought) => {
      if (!isObject(thought)) return fail("Backup contains an invalid thought.");
      const title = thought.title === null ? null : text(thought.title, 200, "Backup contains an invalid thought title.");
      return { id: thought.id as number, typeId: (thought.typeId ?? null) as number | null, title, content: day(thought.content, "Backup contains an invalid thought."), place: placeOf(version, thought), createdAt: thought.createdAt as string, updatedAt: thought.updatedAt as string };
    }),
    wishlistItems: (value.wishlistItems as unknown[]).map((item) => wishOf(item, version === 1))
  };
}

export async function sealBackup(vault: Vault, plain: PlainBackup): Promise<SealedBackup> {
  const [dailyEntries, thoughtTypes, thoughts, wishlistItems] = await Promise.all([
    Promise.all(plain.dailyEntries.map(async (entry) => ({ date: entry.date, ...(await sealDay(vault, entry.date, entry.content)), place: await sealPlace(vault, entry.place, entry.date), createdAt: entry.createdAt, updatedAt: entry.updatedAt }))),
    Promise.all(plain.thoughtTypes.map(async ({ id, name }) => ({ id, name: await vault.seal("type", name) }))),
    Promise.all(plain.thoughts.map(async (thought) => ({ id: thought.id, typeId: thought.typeId, ...(await sealThought(vault, thought.title, thought.content)), place: await sealPlace(vault, thought.place, THOUGHT_PLACE_SCOPE), createdAt: thought.createdAt, updatedAt: thought.updatedAt }))),
    Promise.all(plain.wishlistItems.map(async (item) => ({
      ...item, title: await vault.seal("wish-title", item.title), notes: item.notes === "" ? "" : await vault.seal("wish-notes", item.notes), category: await vault.seal("wish-category", item.category)
    })))
  ]);
  return { schemaVersion: 6, exportedAt: plain.exportedAt, settings: plain.settings, dailyEntries, thoughtTypes, thoughts, wishlistItems };
}

export function downloadJson(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const NOT_A_BACKUP = "This file isn't a Nowment backup. Choose the file you downloaded from Nowment's Backup and restore.";

export function backupFileError(cause: unknown): string {
  if (cause instanceof SyntaxError || !(cause instanceof Error) || cause.message === "Unsupported backup schema.") return NOT_A_BACKUP;
  return cause.message;
}
