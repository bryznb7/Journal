import type { Dashboard } from "./types";

type Activity = Dashboard["activity"];

export function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function heatLevel(words: number): 0 | 1 | 2 | 3 | 4 {
  return words >= 500 ? 4 : words >= 250 ? 3 : words >= 100 ? 2 : words >= 1 ? 1 : 0;
}

export function wordsByDate(activity: Activity): Map<string, number> {
  return new Map(activity.map((day) => [day.date, day.words]));
}

export function heatmapDays(activity: Activity, today: string, weeks = 53): { date: string; words: number; future: boolean }[] {
  const words = wordsByDate(activity);
  const sunday = addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay());
  const start = addDays(sunday, -(weeks - 1) * 7);
  return Array.from({ length: weeks * 7 }, (_, index) => {
    const date = addDays(start, index);
    return { date, words: words.get(date) ?? 0, future: date > today };
  });
}

export function lastDays(activity: Activity, today: string, count: number): { date: string; words: number }[] {
  const words = wordsByDate(activity);
  return Array.from({ length: count }, (_, index) => {
    const date = addDays(today, index - count + 1);
    return { date, words: words.get(date) ?? 0 };
  });
}

export function averageWritten(days: { words: number }[]): number {
  const written = days.filter((day) => day.words > 0);
  return written.length ? Math.round(written.reduce((sum, day) => sum + day.words, 0) / written.length) : 0;
}
