import { localDateString } from "../../lib/dates";

const parts = (date: string) => date.split("-").map(Number);

export function isoWeek(date: string): number {
  const [year, month, day] = parts(date);
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  const thursday = new Date(Date.UTC(year, month - 1, day - weekday + 3));
  return Math.floor((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 864e5 / 7) + 1;
}

export function dayOfYear(date: string): number {
  const [year, month, day] = parts(date);
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 864e5) + 1;
}

export const daysInYear = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 366 : 365;

export function shiftDate(date: string, offset: number): string {
  const [year, month, day] = parts(date);
  return localDateString(new Date(year, month - 1, day + offset, 12));
}

export function shiftMonth(month: string, offset: number): string {
  const [year, index] = parts(month);
  return localDateString(new Date(year, index - 1 + offset, 1, 12)).slice(0, 7);
}

export const mondayFirst = (weekday: number) => (weekday + 6) % 7;

export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const tally = (count: number, one: string, many: string) => count === 0 ? `No ${many}` : plural(count, one, many);

export function daySummary({ thoughts, tags, versions }: { thoughts: number | null; tags: number; versions: number | null }): string {
  return [
    thoughts === null ? "" : tally(thoughts, "thought", "thoughts"),
    tally(tags, "tag", "tags"),
    versions === null ? "" : tally(versions, "version", "versions")
  ].filter(Boolean).join(" · ");
}

export function monthSentence(written: number, monthName: string, current: boolean): string {
  if (written > 0) return `You wrote on ${plural(written, "day", "days")} in ${monthName}`;
  return current ? `Nothing written in ${monthName} yet` : `Nothing written in ${monthName}`;
}

export type DayShortcut = "previous" | "next" | "today";

export function dayShortcut(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; key: string; code: string }): DayShortcut | null {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  if (event.key === "ArrowLeft") return "previous";
  if (event.key === "ArrowRight") return "next";
  if (event.code === "KeyT") return "today";
  return null;
}
