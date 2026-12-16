import { countWords } from "./crypto";
import { dateSpan, isValidDate } from "./dates";
import type { Place } from "./place";
import type { BackupDocument } from "./types";

export type PrintRange = { from: string; to: string };
export type PrintProblem = "missing" | "invalid" | "order";
export type PrintChoice = "this-year" | "last-year" | "year" | "dates";
export type PrintField = "year" | "from" | "to";
export type PrintDay = { date: string; content: string; words: number; place: Place | null };
export type PrintBook = { days: PrintDay[]; words: number };
type PartsResult = { value: string } | { error: string } | null;

export const PRINT_FIRST = 40;
export const PRINT_BATCH = 80;

export { countWords };

export function yearRange(year: number): PrintRange {
  const digits = String(year).padStart(4, "0");
  return { from: `${digits}-01-01`, to: `${digits}-12-31` };
}

export function printHref(range: PrintRange): string {
  return `/print?from=${range.from}&to=${range.to}`;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parsePrintRange(fromValue: string | string[] | undefined, toValue: string | string[] | undefined): { range: PrintRange } | { problem: PrintProblem } {
  const from = first(fromValue);
  const to = first(toValue);
  if (!from || !to) return { problem: "missing" };
  if (!isValidDate(from) || !isValidDate(to)) return { problem: "invalid" };
  if (from > to) return { problem: "order" };
  return { range: { from, to } };
}

export function printChoiceRange(choice: PrintChoice, input: { year: string; from: PartsResult; to: PartsResult }, today: string): { range: PrintRange } | { errors: Partial<Record<PrintField, string>> } {
  const thisYear = Number(today.slice(0, 4));
  if (choice === "this-year") return { range: yearRange(thisYear) };
  if (choice === "last-year") return { range: yearRange(thisYear - 1) };
  if (choice === "year") {
    const year = input.year.trim();
    if (!year) return { errors: { year: "Enter a year." } };
    if (!/^\d{4}$/.test(year)) return { errors: { year: "Enter the year as four digits." } };
    if (Number(year) > thisYear) return { errors: { year: "Enter a year that isn't after this one." } };
    return { range: yearRange(Number(year)) };
  }
  const errors: Partial<Record<PrintField, string>> = {};
  if (!input.from) errors.from = "Enter the first day.";
  else if ("error" in input.from) errors.from = input.from.error;
  if (!input.to) errors.to = "Enter the last day.";
  else if ("error" in input.to) errors.to = input.to.error;
  if (!input.from || !input.to || "error" in input.from || "error" in input.to) return { errors };
  if (input.from.value > input.to.value) return { errors: { to: "Enter a last day that isn't before the first day." } };
  return { range: { from: input.from.value, to: input.to.value } };
}

export function printTitle(fromValue: string | string[] | undefined, toValue: string | string[] | undefined): string {
  const parsed = parsePrintRange(fromValue, toValue);
  return "range" in parsed ? `Nowment journal – ${dateSpan(parsed.range.from, parsed.range.to)}` : "Print – Nowment";
}

export function emptyRangeText(range: PrintRange): string {
  const span = dateSpan(range.from, range.to);
  if (range.from === range.to) return `Nothing written on ${span}.`;
  if (/^\d{4}$/.test(span)) return `Nothing written in ${span}.`;
  return `Nothing written from ${span}.`;
}

export function printBook(doc: BackupDocument, range: PrintRange): PrintBook {
  const days = doc.dailyEntries
    .filter((entry) => entry.date >= range.from && entry.date <= range.to)
    .map((entry) => ({ date: entry.date, content: entry.content, words: countWords(entry.content), place: entry.place ?? null }))
    .filter((day) => day.words > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { days, words: days.reduce((total, day) => total + day.words, 0) };
}
