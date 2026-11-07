import { addDays, lastDays } from "./activity";
import type { Dashboard, MoodCheckin, WishlistItem } from "./types";

export function weekSummary(activity: Dashboard["activity"], today: string) {
  const days = lastDays(activity, today, 7);
  return {
    days,
    daysWritten: days.filter((day) => day.words > 0).length,
    totalWords: days.reduce((sum, day) => sum + day.words, 0),
  };
}

export function goalsDue(items: WishlistItem[], today: string): { item: WishlistItem; overdue: boolean }[] {
  const last = addDays(today, 6);
  return items
    .filter((item) => item.state !== "complete" && item.state !== "dropped" && item.endsOn <= last)
    .sort((a, b) => a.endsOn.localeCompare(b.endsOn))
    .map((item) => ({ item, overdue: item.endsOn < today }));
}

export function goalsCompletedIn(items: WishlistItem[], year: number) {
  return items.filter((item) => item.completedAt && new Date(item.completedAt).getFullYear() === year).length;
}

// The API sends Go's time.Weekday: 0 is Sunday.
export const weekdayName = (n: number) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][n];

export const MOOD_LABELS = ["Rough", "Low", "Okay", "Good", "Great"];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function moodAverages(rows: MoodCheckin[], count: number, indexOf: (date: string) => number) {
  const sums = Array<number>(count).fill(0);
  const days = Array<number>(count).fill(0);
  for (const row of rows) {
    const i = indexOf(row.date);
    sums[i] += row.mood;
    days[i]++;
  }
  return sums.map((sum, i) => ({ average: days[i] ? Math.round((sum / days[i]) * 10) / 10 : null, days: days[i] }));
}

// UTC parsing keeps a YYYY-MM-DD date on its own weekday in every time zone.
export function moodByWeekday(rows: MoodCheckin[]) {
  const buckets = moodAverages(rows, 7, (date) => new Date(`${date}T00:00:00Z`).getUTCDay());
  return [1, 2, 3, 4, 5, 6, 0].map((n) => ({ name: weekdayName(n), short: weekdayName(n).slice(0, 3), ...buckets[n] }));
}

export function moodByMonth(rows: MoodCheckin[]) {
  return moodAverages(rows, 12, (date) => Number(date.slice(5, 7)) - 1).map((bucket, i) => ({ name: MONTHS[i], short: MONTHS[i].slice(0, 3), ...bucket }));
}
