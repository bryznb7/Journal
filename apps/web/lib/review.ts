import { addDays, lastDays } from "./activity";
import type { Dashboard, WishlistItem } from "./types";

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
