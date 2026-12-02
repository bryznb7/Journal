import type { MemoryItem } from "./types";

export function memoryHref(item: MemoryItem): string {
  return item.kind === "journal" ? `/journal/${item.date}` : `/thoughts/${item.id}`;
}

export function memoryDayLabel(day: string, locale?: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString(locale, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

export function memoryRequestPath(timeZone: string, cursor: string | null): string {
  const query = new URLSearchParams({ timeZone });
  if (cursor) query.set("cursor", cursor);
  return `/api/memories?${query}`;
}

export function appendMemoryPage(existing: MemoryItem[], next: MemoryItem[]) {
  const items = [...existing, ...next];
  const groups: { day: string; items: MemoryItem[] }[] = [];
  const firstNewFocus: { kind: "day" | "item"; index: number } | null = next.length
    ? { kind: next[0].occurredOn === existing.at(-1)?.occurredOn ? "item" : "day", index: existing.length }
    : null;
  for (const item of items) {
    if (groups.at(-1)?.day !== item.occurredOn) groups.push({ day: item.occurredOn, items: [] });
    groups.at(-1)!.items.push(item);
  }
  return { items, groups, firstNewFocus };
}

export function yearsAgoLabel(occurredOn: string, today: string): string {
  if (occurredOn === today) return "Today";
  const years = Number(today.slice(0, 4)) - Number(occurredOn.slice(0, 4)) - (today.slice(5) < occurredOn.slice(5) ? 1 : 0);
  if (years >= 1) return years === 1 ? "One year ago" : `${years} years ago`;
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${occurredOn}T00:00:00Z`)) / 86_400_000);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "Last week";
  if (days < 30) return `${Math.floor(days / 7)} weeks ago`;
  const months = (Number(today.slice(0, 4)) - Number(occurredOn.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(occurredOn.slice(5, 7)) - (today.slice(8) < occurredOn.slice(8) ? 1 : 0);
  return months <= 1 ? "Last month" : `${months} months ago`;
}

export function onThisDayPath(date: string, timeZone: string): string {
  return `/api/memories/on-this-day?${new URLSearchParams({ date, timeZone })}`;
}

export function onThisDayLabel(occurredOn: string, today: string): string {
  const years = Number(today.slice(0, 4)) - Number(occurredOn.slice(0, 4));
  return years === 1 ? "One year ago" : `${years} years ago`;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function realDate(value: string): boolean {
  if (!isoDate.test(value) || value < "1000-01-01") return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function memoryDateParam(value: string | null, today: string): string {
  return value && realDate(value) && value <= today ? value : today;
}

export function isPickableDate(value: string, today: string): boolean {
  return realDate(value) && value <= today;
}

export function shiftDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function memoriesHref(date: string, today: string, year?: number): string {
  const query = new URLSearchParams();
  if (date !== today) query.set("date", date);
  if (year !== undefined) query.set("year", String(year));
  const search = query.toString();
  return search ? `/memories?${search}` : "/memories";
}

export function memoryDateLabel(date: string, locale?: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "long" });
}

export function memoryWeekday(day: string, locale?: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString(locale, { weekday: "long" });
}

export function dayOfYear(day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`)) / 86_400_000) + 1;
}

export type MemoryYear = { year: number; day: string; items: MemoryItem[]; words: number; thoughts: number };

export function memoryYears(items: MemoryItem[]): MemoryYear[] {
  const years = new Map<number, MemoryYear>();
  for (const item of items) {
    const year = Number(item.occurredOn.slice(0, 4));
    const entry = years.get(year) ?? { year, day: item.occurredOn, items: [], words: 0, thoughts: 0 };
    entry.items.push(item);
    if (item.kind === "journal") { entry.words += item.wordCount; entry.day = item.date; } else entry.thoughts += 1;
    years.set(year, entry);
  }
  for (const entry of years.values()) entry.items.sort((a, b) => a.kind === b.kind ? 0 : a.kind === "journal" ? -1 : 1);
  return [...years.values()].sort((a, b) => b.year - a.year);
}

export function memoryYearParam(value: string | null, years: MemoryYear[]): MemoryYear | null {
  return years.find((entry) => String(entry.year) === value) ?? years[0] ?? null;
}

export function memoryYearSummary(entry: Pick<MemoryYear, "items" | "words" | "thoughts">): string {
  const parts: string[] = [];
  if (entry.items.some((item) => item.kind === "journal")) parts.push(`${entry.words} ${entry.words === 1 ? "word" : "words"}`);
  if (entry.thoughts) parts.push(`${entry.thoughts} ${entry.thoughts === 1 ? "thought" : "thoughts"}`);
  return parts.join(" · ");
}

export function unwrittenYears(written: number[], dateYear: number): number[] {
  if (!written.length) return [];
  const have = new Set(written);
  const result: number[] = [];
  for (let year = dateYear - 1; year >= Math.min(...written); year--) if (!have.has(year)) result.push(year);
  return result;
}

export function unwrittenLabel(years: number[]): string {
  const runs: number[][] = [];
  for (const year of [...years].sort((a, b) => b - a)) {
    const run = runs.at(-1);
    if (run && run.at(-1)! - 1 === year) run.push(year); else runs.push([year]);
  }
  return runs.length ? `Nothing written in ${runs.map((run) => run.length === 1 ? `${run[0]}` : `${run.at(-1)} to ${run[0]}`).join(", ")}` : "";
}
