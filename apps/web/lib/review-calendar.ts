import { addDays, wordsByDate } from "./activity";
import { markdownToPlain } from "./markdown";
import type { Dashboard } from "./types";

type Activity = Dashboard["activity"];

type CalendarDay ={ date: string; day: number; words: number; tint: 0 | 1 | 2; today: boolean; future: boolean };
export type CalendarMonth = { month: string; lead: number; days: CalendarDay[]; written: number };

export function mondayIndex(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function longPageWords(words: number[]): number {
  const written = words.filter((value) => value > 0).sort((a, b) => a - b);
  if (!written.length) return 0;
  const middle = Math.floor(written.length / 2);
  return written.length % 2 ? written[middle] : Math.round((written[middle - 1] + written[middle]) / 2);
}

function daysInMonth(year: number, month: number): number {
  return [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function yearMonths(activity: Activity, year: number, today: string, first: string | null = null): CalendarMonth[] {
  const words = wordsByDate(activity);
  const currentYear = Number(today.slice(0, 4));
  const count = year < currentYear ? 12 : year === currentYear ? Number(today.slice(5, 7)) : 0;
  const start = first && Number(first.slice(0, 4)) === year ? Math.min(Number(first.slice(5, 7)) - 1, count) : 0;
  const months = Array.from({ length: count - start }, (_, offset) => {
    const index = start + offset;
    const key = `${String(year).padStart(4, "0")}-${String(index + 1).padStart(2, "0")}`;
    const days = Array.from({ length: daysInMonth(year, index + 1) }, (_, offset) => {
      const date = `${key}-${String(offset + 1).padStart(2, "0")}`;
      const future = date > today;
      return { date, day: offset + 1, words: future ? 0 : words.get(date) ?? 0, tint: 0 as CalendarDay["tint"], today: date === today, future };
    });
    return { month: key, lead: mondayIndex(`${key}-01`), days, written: days.filter((day) => day.words > 0).length };
  });
  const threshold = longPageWords(months.flatMap((entry) => entry.days.map((day) => day.words)));
  for (const entry of months) for (const day of entry.days) day.tint = day.words <= 0 ? 0 : day.words >= threshold ? 2 : 1;
  return months;
}

export function yearAgoThisWeek(activity: Activity, today: string): { date: string; words: number } | null {
  const from = addDays(today, -370);
  const to = addDays(today, -364);
  const days = activity.filter((day) => day.words > 0 && day.date >= from && day.date <= to);
  return days.length ? days.reduce((latest, day) => (day.date > latest.date ? day : latest)) : null;
}

export function firstLine(content: string): string {
  return markdownToPlain(content).split("\n").map((line) => line.trim()).find(Boolean) ?? "";
}

export function excerpt(content: string, limit = 280): string {
  const text = markdownToPlain(content).replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const space = cut.lastIndexOf(" ");
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, "")}…`;
}
