import type { Dashboard } from "./types";

type Activity = Dashboard["activity"];

export function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function wordsByDate(activity: Activity): Map<string, number> {
  return new Map(activity.map((day) => [day.date, day.words]));
}

export function lastDays(activity: Activity, today: string, count: number): { date: string; words: number }[] {
  const words = wordsByDate(activity);
  return Array.from({ length: count }, (_, index) => {
    const date = addDays(today, index - count + 1);
    return { date, words: words.get(date) ?? 0 };
  });
}
