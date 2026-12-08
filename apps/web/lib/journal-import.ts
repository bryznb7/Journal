import { addDays } from "./activity";
import { dayInZone, isValidDate, shortDay } from "./dates";
import { htmlToMarkdown, looksLikeHtml } from "./html-to-markdown";
import { isTagWord, parseTags } from "./tags";
import type { ImportConflict, ImportEntry, ImportPlan, ImportPolicy, ImportPreview, ImportResult } from "./types";
import { EntryError, listZip, PickError, readZipItem, zipReasons } from "./zip";

const MiB = 1024 * 1024;
export const MAX_TEXT_FILE_BYTES = 8 * MiB;
export const MAX_JSON_FILE_BYTES = 200 * MiB;
export const MAX_PICK_BYTES = 200 * MiB;
export const MAX_DAY_BYTES = 2 * MiB - 1024;
export const MAX_BATCH_DAYS = 5000;
export const MAX_BATCH_BYTES = 50 * MiB;
export const LIST_LIMIT = 100;

export const pickTooLarge = "These files hold more than 200 MiB of text. Choose fewer files.";

export const reasons = {
  ...zipReasons,
  noDate: "No date in the file name or front matter",
  notText: "Not a text file",
  notJson: "Not valid JSON",
  unknownJson: "Not a Day One, Journey or Dearo file",
  tooLargeText: "Larger than 8 MiB",
  tooLargeJson: "Larger than 200 MiB"
};

export type ImportFile = { path: string; blob: Blob };
export type NotImported = { name: string; reason: string };
export type ImportItem = { date: string; text: string; tags: string[]; at: number | null; path: string };
export type ImportSources = {
  dayOne: { files: number; entries: number };
  journey: { files: number; entries: number };
  text: { files: number };
  dearo: { files: number; days: number };
};
export type ImportReading = {
  days: ImportEntry[];
  sources: ImportSources;
  media: number;
  otherFiles: number;
  droppedTags: string[];
  backupOther: number;
  future: number;
  tooLong: string[];
  notImported: NotImported[];
};

type Found = {
  items: ImportItem[];
  sources: ImportSources;
  media: number;
  otherFiles: number;
  dropped: Map<string, string>;
  backupOther: number;
  notImported: NotImported[];
};
type Kind = "zip" | "json" | "text" | "other";
type Fields = Record<string, unknown>;

const NUL = String.fromCharCode(0);
const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;
const ENTRY_BYTES = byteLength(JSON.stringify({ date: "0000-00-00", content: "" })) - 2;
const BODY_BYTES = byteLength(JSON.stringify({ entries: [], policy: "replace", dryRun: false }));
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const hasItems = (value: unknown) => Array.isArray(value) && value.length > 0;
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const unixLines = (text: string) => text.replace(/\r\n?/g, "\n");
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const joinAnd = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

export function saveBodyBytes(content: string): number {
  return byteLength(JSON.stringify(content));
}

export function isBlankText(text: string): boolean {
  return !/[^\s\u0085]/.test(text);
}

export function importBody(entries: ImportEntry[], policy: ImportPolicy, dryRun: boolean): string {
  return JSON.stringify({ entries: entries.map(({ date, content }) => ({ date, content })), policy, dryRun });
}

function segments(path: string): string[] {
  return path.split("/").filter((part) => part !== "" && part !== ".");
}

export function unsafePath(path: string): boolean {
  return path.startsWith("/") || path.includes("\\") || path.includes(NUL) || /^[A-Za-z]:/.test(path) || path.split("/").includes("..");
}

export function hiddenPath(path: string): boolean {
  return segments(path).some((part) => part.startsWith(".") || part === "__MACOSX");
}

function kindOf(path: string): Kind {
  const name = segments(path).pop() ?? "";
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (extension === "zip" || extension === "json") return extension;
  return extension === "md" || extension === "markdown" || extension === "txt" ? "text" : "other";
}

function decode(data: Uint8Array, label: string): string | null {
  try { return new TextDecoder(label, { fatal: true }).decode(data); } catch { return null; }
}

function decodeText(data: Uint8Array): string | null {
  if (data[0] === 0xff && data[1] === 0xfe) return decode(data, "utf-16le");
  if (data[0] === 0xfe && data[1] === 0xff) return decode(data, "utf-16be");
  return decode(data, "utf-8");
}

function nameDate(path: string): string | null {
  const parts = segments(path);
  for (const match of (parts[parts.length - 1] ?? "").matchAll(/\d{4}-\d{2}-\d{2}/g)) {
    if (isValidDate(match[0])) return match[0];
  }
  const [year, month, file] = parts.slice(-3);
  const day = /^(\d{2})\.[^.]+$/.exec(file ?? "")?.[1];
  const date = `${year}-${month}-${day}`;
  return parts.length >= 3 && /^\d{4}$/.test(year) && /^\d{2}$/.test(month) && day && isValidDate(date) ? date : null;
}

export function parseTextFile(path: string, data: Uint8Array): ImportItem | NotImported {
  const decoded = decodeText(data);
  if (decoded === null || decoded.includes(NUL)) return { name: path, reason: reasons.notText };
  let text = unixLines(decoded);
  let date: string | null = null;
  const front = /^---[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (front) {
    text = text.slice(front[0].length);
    const value = (/^date:[ \t]*(.*)$/im.exec(front[1] ?? "")?.[1] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2").slice(0, 10);
    if (isValidDate(value)) date = value;
  }
  date ??= nameDate(path);
  if (!date) return { name: path, reason: reasons.noDate };
  return { date, text: text.trim(), tags: [], at: null, path };
}

export function cleanDayOneText(text: string): string {
  return unixLines(text)
    .replace(/!\[[^\]\n]*\]\(dayone-moment:[^)\n]*\)/g, "")
    .replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function keepTags(tags: string[], found: Found): string[] {
  const kept: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#/, "");
    if (!tag) continue;
    if (isTagWord(`#${tag}`)) kept.push(tag);
    else if (!found.dropped.has(tag.toLowerCase())) found.dropped.set(tag.toLowerCase(), raw.trim());
  }
  return kept;
}

function parseDayOne(path: string, entries: unknown[], found: Found, timeZone: string | undefined) {
  found.sources.dayOne.files++;
  found.sources.dayOne.entries += entries.length;
  entries.forEach((entry, index) => {
    const creation = isFields(entry) && typeof entry.creationDate === "string" && /^\d{4}-\d{2}-\d{2}T/.test(entry.creationDate) ? Date.parse(entry.creationDate) : NaN;
    const date = isFields(entry) ? dayInZone(creation, typeof entry.timeZone === "string" ? entry.timeZone : timeZone) : null;
    if (!isFields(entry) || date === null) { found.notImported.push({ name: path, reason: `Entry ${index + 1}: no valid date` }); return; }
    const raw = typeof entry.text === "string" ? entry.text : "";
    if (["photos", "videos", "audios", "pdfAttachments"].some((key) => hasItems(entry[key])) || raw.includes("dayone-moment:")) found.media++;
    const text = cleanDayOneText(raw);
    if (!isBlankText(text)) found.items.push({ date, text, tags: keepTags(strings(entry.tags), found), at: creation, path });
  });
}

const isJourneyEntry = (value: unknown): value is Fields => isFields(value) && typeof value.date_journal === "number" && typeof value.text === "string";

function parseJourney(path: string, entries: Fields[], found: Found, timeZone: string | undefined) {
  found.sources.journey.files++;
  found.sources.journey.entries += entries.length;
  entries.forEach((entry, index) => {
    const zone = typeof entry.timezone === "string" ? entry.timezone : typeof entry.timeZone === "string" ? entry.timeZone : timeZone;
    const at = Number(entry.date_journal);
    const date = dayInZone(at, zone);
    if (date === null) { found.notImported.push({ name: path, reason: `Entry ${index + 1}: no valid date` }); return; }
    if (["photos", "audios", "videos"].some((key) => hasItems(entry[key]))) found.media++;
    const raw = String(entry.text);
    const text = looksLikeHtml(raw) ? htmlToMarkdown(raw) : unixLines(raw).trim();
    if (!isBlankText(text)) found.items.push({ date, text, tags: keepTags(strings(entry.tags), found), at, path });
  });
}

const isBackup = (value: unknown): value is Fields => isFields(value) && typeof value.schemaVersion === "number" && Number.isInteger(value.schemaVersion)
  && value.schemaVersion >= 1 && value.schemaVersion <= 4 && Array.isArray(value.dailyEntries);

function parseBackup(path: string, backup: Fields, found: Found) {
  const days = backup.dailyEntries as unknown[];
  found.sources.dearo.files++;
  found.sources.dearo.days += days.length;
  found.backupOther += (Array.isArray(backup.thoughts) ? backup.thoughts.length : 0) + (Array.isArray(backup.wishlistItems) ? backup.wishlistItems.length : 0);
  days.forEach((day, index) => {
    if (!isFields(day) || typeof day.date !== "string" || !isValidDate(day.date) || typeof day.content !== "string") {
      found.notImported.push({ name: path, reason: `Day ${index + 1}: not a valid day` });
      return;
    }
    if (!isBlankText(day.content)) found.items.push({ date: day.date, text: day.content, tags: [], at: null, path });
  });
}

function readJson(path: string, data: Uint8Array, found: Found, timeZone: string | undefined) {
  let value: unknown;
  try {
    const text = decode(data, "utf-8");
    if (text === null) throw new Error();
    value = JSON.parse(text);
  } catch {
    found.notImported.push({ name: path, reason: reasons.notJson });
    return;
  }
  if (isFields(value) && Array.isArray(value.entries) && value.entries.some((entry) => isFields(entry) && typeof entry.creationDate === "string")) parseDayOne(path, value.entries, found, timeZone);
  else if (isBackup(value)) parseBackup(path, value, found);
  else if (isJourneyEntry(value)) parseJourney(path, [value], found, timeZone);
  else if (Array.isArray(value) && value.length > 0 && value.every(isJourneyEntry)) parseJourney(path, value, found, timeZone);
  else found.notImported.push({ name: path, reason: reasons.unknownJson });
}

function order(a: { item: ImportItem; index: number }, b: { item: ImportItem; index: number }): number {
  if (a.item.at !== null && b.item.at !== null) return a.item.at - b.item.at || a.index - b.index;
  if (a.item.at !== null) return -1;
  if (b.item.at !== null) return 1;
  return compare(a.item.path, b.item.path) || a.index - b.index;
}

export function combineDays(items: ImportItem[], today: string): { days: ImportEntry[]; future: number; tooLong: string[] } {
  const byDate = new Map<string, ImportItem[]>();
  for (const item of items) {
    const group = byDate.get(item.date);
    if (group) group.push(item);
    else byDate.set(item.date, [item]);
  }
  const days: ImportEntry[] = [];
  const tooLong: string[] = [];
  let future = 0;
  const latest = addDays(today, 1);
  for (const date of [...byDate.keys()].sort(compare)) {
    const ordered = (byDate.get(date) ?? []).map((item, index) => ({ item, index })).sort(order).map(({ item }) => item);
    let content = ordered.map((item) => item.text.split(NUL).join("").trim()).filter((text) => !isBlankText(text)).join("\n\n");
    if (isBlankText(content)) continue;
    const seen = new Set(parseTags(content));
    const tags: string[] = [];
    for (const tag of ordered.flatMap((item) => item.tags)) {
      if (seen.has(tag.toLowerCase())) continue;
      seen.add(tag.toLowerCase());
      tags.push(`#${tag}`);
    }
    if (tags.length) content += `\n\n${tags.join(" ")}`;
    if (date > latest) future++;
    else if (saveBodyBytes(content) > MAX_DAY_BYTES) tooLong.push(date);
    else days.push({ date, content });
  }
  return { days, future, tooLong };
}

export function importBatches(days: ImportEntry[], maxDays = MAX_BATCH_DAYS, maxBytes = MAX_BATCH_BYTES): ImportEntry[][] {
  const batches: ImportEntry[][] = [];
  let batch: ImportEntry[] = [];
  let size = BODY_BYTES;
  for (const day of days) {
    const bytes = ENTRY_BYTES + saveBodyBytes(day.content);
    if (batch.length > 0 && (batch.length >= maxDays || size + 1 + bytes > maxBytes)) {
      batches.push(batch);
      batch = [];
      size = BODY_BYTES;
    }
    size += (batch.length > 0 ? 1 : 0) + bytes;
    batch.push(day);
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

const fileLimit = (kind: "json" | "text") => (kind === "json" ? MAX_JSON_FILE_BYTES : MAX_TEXT_FILE_BYTES);
const tooLarge = (kind: "json" | "text") => (kind === "json" ? reasons.tooLargeJson : reasons.tooLargeText);

async function readZip(file: ImportFile, found: Found, take: (count: number) => void, read: (path: string, kind: "json" | "text", data: Uint8Array) => void) {
  for (const item of await listZip(file.blob)) {
    const name = `${file.path}/${item.name}`;
    if (unsafePath(item.name)) { found.notImported.push({ name, reason: reasons.unsafe }); continue; }
    if (hiddenPath(item.name) || item.name.endsWith("/")) continue;
    const kind = kindOf(item.name);
    if (kind === "other") { found.otherFiles++; continue; }
    if (kind === "zip") { found.notImported.push({ name, reason: reasons.nested }); continue; }
    const reason = item.encrypted ? reasons.encrypted
      : item.method !== 0 && item.method !== 8 ? reasons.method
      : item.size > fileLimit(kind) ? tooLarge(kind) : null;
    if (reason !== null) { found.notImported.push({ name, reason }); continue; }
    let data: Uint8Array;
    try {
      data = await readZipItem(file.blob, item, take);
    } catch (cause) {
      if (!(cause instanceof EntryError)) throw cause;
      found.notImported.push({ name, reason: cause.message });
      continue;
    }
    read(name, kind, data);
  }
}

export async function readImportFiles(files: ImportFile[], options: { today: string; timeZone?: string }): Promise<ImportReading> {
  const found: Found = {
    items: [], media: 0, otherFiles: 0, dropped: new Map(), backupOther: 0, notImported: [],
    sources: { dayOne: { files: 0, entries: 0 }, journey: { files: 0, entries: 0 }, text: { files: 0 }, dearo: { files: 0, days: 0 } }
  };
  let used = 0;
  const take = (bytes: number) => {
    used += bytes;
    if (used > MAX_PICK_BYTES) throw new PickError(pickTooLarge);
  };
  const read = (path: string, kind: "json" | "text", data: Uint8Array) => {
    if (kind === "json") { readJson(path, data, found, options.timeZone); return; }
    const item = parseTextFile(path, data);
    if ("reason" in item) { found.notImported.push(item); return; }
    found.sources.text.files++;
    found.items.push(item);
  };
  for (const file of [...files].sort((a, b) => compare(a.path, b.path))) {
    if (hiddenPath(file.path)) continue;
    const kind = kindOf(file.path);
    if (kind === "other") { found.otherFiles++; continue; }
    if (kind === "zip") { await readZip(file, found, take, read); continue; }
    if (file.blob.size > fileLimit(kind)) { found.notImported.push({ name: file.path, reason: tooLarge(kind) }); continue; }
    take(file.blob.size);
    read(file.path, kind, new Uint8Array(await file.blob.arrayBuffer()));
  }
  const combined = combineDays(found.items, options.today);
  return {
    days: combined.days, future: combined.future, tooLong: combined.tooLong, sources: found.sources, media: found.media,
    otherFiles: found.otherFiles, droppedTags: [...found.dropped.values()], backupOther: found.backupOther, notImported: found.notImported
  };
}

export function addResults(a: ImportResult, b: ImportResult): ImportResult {
  return {
    created: a.created + b.created, merged: a.merged + b.merged, replaced: a.replaced + b.replaced,
    skipped: a.skipped + b.skipped, identical: a.identical + b.identical, tooLong: [...a.tooLong, ...b.tooLong]
  };
}

export function sumPreviews(previews: ImportPreview[]): ImportPreview {
  const empty: ImportPlan = { created: 0, merged: 0, replaced: 0, skipped: 0, identical: 0, tooLong: [], bytes: 0 };
  const plan = (policy: ImportPolicy) => previews.reduce<ImportPlan>((sum, preview) => ({ ...addResults(sum, preview[policy]), bytes: sum.bytes + preview[policy].bytes }), empty);
  return {
    skip: plan("skip"), merge: plan("merge"), replace: plan("replace"), conflicts: previews.flatMap((preview) => preview.conflicts),
    used: Math.max(0, ...previews.map((preview) => preview.used)), cap: Math.max(0, ...previews.map((preview) => preview.cap))
  };
}

export function writtenDays(plan: ImportResult): number {
  return plan.created + plan.merged + plan.replaced;
}

export function sourceLines({ dayOne, journey, text, dearo }: ImportSources): string[] {
  const lines: string[] = [];
  if (dayOne.files) lines.push(`Day One: ${count(dayOne.files, "file", "files")}, ${count(dayOne.entries, "entry", "entries")}`);
  if (journey.files) lines.push(`Journey: ${count(journey.files, "file", "files")}${journey.entries === journey.files ? "" : `, ${count(journey.entries, "entry", "entries")}`}`);
  if (text.files) lines.push(`Markdown or text: ${count(text.files, "file", "files")}`);
  if (dearo.files) lines.push(`Dearo backup: ${count(dearo.files, "file", "files")}, ${count(dearo.days, "day", "days")}`);
  return lines;
}

export function foundText(reading: ImportReading): string {
  return reading.days.length ? `Found ${count(reading.days.length, "day", "days")} to import.` : "No dated writing was found to import.";
}

export function leftOutLines(reading: ImportReading, today: string): string[] {
  const lines: string[] = [];
  if (reading.media) lines.push(`Photos and other media in ${count(reading.media, "entry", "entries")} were left out; only the text is imported.`);
  if (reading.otherFiles) lines.push(`${count(reading.otherFiles, "other file, such as a photo, was", "other files, such as photos, were")} not read.`);
  if (reading.droppedTags.length) lines.push(`Tags Dearo cannot keep: ${reading.droppedTags.join(", ")}.`);
  if (reading.backupOther) lines.push(`Only journal days are imported from a Dearo backup; ${count(reading.backupOther, "thought or wishlist item was", "thoughts and wishlist items were")} left out.`);
  if (reading.future) lines.push(`${count(reading.future, "day dated in the future was", "days dated in the future were")} left out.`);
  if (reading.tooLong.length) lines.push(`Too long for one day: ${reading.tooLong.map((date) => shortDay(date, today)).join(", ")}.`);
  for (const { name, reason } of reading.notImported) lines.push(`${name}: ${reason}.`);
  return lines;
}

export function planLines(preview: ImportPreview, policy: ImportPolicy): string[] {
  const plan = preview[policy];
  const lines: string[] = [];
  if (plan.created) lines.push(`${count(plan.created, "new day", "new days")} to add.`);
  if (plan.identical) lines.push(`${count(plan.identical, "day is", "days are")} already the same in Dearo.`);
  if (preview.conflicts.length) lines.push(`${count(preview.conflicts.length, "day you have already written has", "days you have already written have")} different text.`);
  if (plan.skipped) lines.push(`${count(plan.skipped, "day keeps", "days keep")} only your text.`);
  if (plan.merged) lines.push(`${count(plan.merged, "day gets", "days get")} the imported text below yours.`);
  if (plan.replaced) lines.push(`${count(plan.replaced, "day gets", "days get")} the imported text in place of yours, and yours stays in version history.`);
  if (plan.tooLong.length) lines.push(`${count(plan.tooLong.length, "day is", "days are")} left as written, because both texts together would be too long for one day.`);
  return lines;
}

export function conflictLine(conflict: ImportConflict, today: string): string {
  return `${shortDay(conflict.date, today)}: yours ${count(conflict.existingWords, "word", "words")}, imported ${count(conflict.importedWords, "word", "words")}`;
}

export function storageText(preview: ImportPreview, policy: ImportPolicy): string | null {
  const bytes = preview[policy].bytes;
  if (bytes <= 0 || preview.used + bytes <= preview.cap) return null;
  const needed = (Math.ceil((bytes / MiB) * 10) / 10).toFixed(1);
  const free = (Math.floor((Math.max(0, preview.cap - preview.used) / MiB) * 10) / 10).toFixed(1);
  return `This import needs about ${needed} MiB more and your Dearo has ${free} MiB free.`;
}

export function importQuestion(plan: ImportResult): string {
  const actions: string[] = [];
  if (plan.created) actions.push(`import ${count(plan.created, "new day", "new days")}`);
  if (plan.replaced) actions.push(`replace ${count(plan.replaced, "day", "days")} you have already written`);
  if (plan.merged) actions.push(`add the imported text below ${count(plan.merged, "day", "days")} you have already written`);
  const sentences = [`${capital(joinAnd(actions))}?`];
  if (plan.replaced) sentences.push("The text you replace stays in each day's version history.");
  if (plan.merged) sentences.push("What you wrote stays first, and each day's earlier text stays in its version history.");
  if (plan.skipped) sentences.push(`${count(plan.skipped, "day you have already written stays as it is", "days you have already written stay as they are")}.`);
  return sentences.join(" ");
}

export function importResultText(result: ImportResult): string {
  const actions: string[] = [];
  if (result.created) actions.push(`imported ${count(result.created, "new day", "new days")}`);
  if (result.replaced) actions.push(`replaced ${count(result.replaced, "day", "days")}`);
  if (result.merged) actions.push(`added to ${count(result.merged, "day", "days")}`);
  const sentences = [actions.length ? `${capital(joinAnd(actions))}.` : "Nothing new to import."];
  if (result.identical) sentences.push(`${count(result.identical, "day was", "days were")} already in Dearo.`);
  if (result.skipped) sentences.push(`${count(result.skipped, "day you had already written was", "days you had already written were")} left as written.`);
  if (result.tooLong.length) sentences.push(`${count(result.tooLong.length, "day was", "days were")} left as written, because both texts together would be too long.`);
  return sentences.join(" ");
}

export function checkingText(part: number, parts: number): string {
  return parts > 1 ? `Checking part ${part + 1} of ${parts}…` : "Checking what is already in Dearo…";
}

export function progressText(part: number, batches: ImportEntry[][]): string {
  return batches.length > 1 ? `Importing part ${part + 1} of ${batches.length}…` : `Importing ${count(batches[0]?.length ?? 0, "day", "days")}…`;
}

export function stoppedText(part: number, parts: number): string {
  return part === 0 ? "The import stopped." : `Imported ${part} of ${parts} parts.`;
}
