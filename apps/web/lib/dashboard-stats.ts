import { addDays, lastDays } from "./activity";
import { weekdayName } from "./review";
import type { Dashboard } from "./types";

type Day = { date: string; words: number };

const sum = (days: Day[]) => days.reduce((total, day) => total + day.words, 0);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

// Missing dates count as 0 words, so a browser today one day ahead of the server's activity is safe.
export function dashboardStats(activity: Dashboard["activity"], today: string) {
  const week = lastDays(activity, today, 7);
  const weekWords = sum(week);
  const prevWords = sum(lastDays(activity, addDays(today, -7), 7));
  const written = lastDays(activity, today, 91).filter((day) => day.words > 0);
  const sorted = written.map((day) => day.words).sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const day of written) counts[weekday(day.date)]++;
  const longest = week.reduce<Day | null>((best, day) => (day.words > (best?.words ?? 0) ? day : best), null);
  return {
    week,
    weekWords,
    prevWords,
    change: prevWords ? Math.round(((weekWords - prevWords) / prevWords) * 100) : null,
    daysThisWeek: week.filter((day) => day.words > 0).length,
    words14: sum(lastDays(activity, today, 14)),
    longest,
    typicalEntry: !sorted.length ? null : sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2),
    bestWeekday: written.length ? counts.indexOf(Math.max(...counts)) : null,
    entriesThisYear: activity.filter((day) => day.date.startsWith(today.slice(0, 4)) && day.date <= today).length
  };
}

export type DashboardStats = ReturnType<typeof dashboardStats>;

export const reviewYear = (today: string) => Number(today.slice(0, 4)) - (today.slice(5, 7) === "01" ? 1 : 0);

export function weeklySummary(stats: DashboardStats): string {
  if (!stats.weekWords) return "No pages in the last 7 days yet. Today’s page is open whenever you are.";
  const words = `${stats.weekWords.toLocaleString()} ${stats.weekWords === 1 ? "word" : "words"}`;
  const longest = stats.longest ? `, and your longest entry was on ${weekdayName(weekday(stats.longest.date))}` : "";
  const more = stats.change !== null && stats.change > 0 ? ` That’s ${stats.change}% more than the week before.` : "";
  return `You wrote on ${stats.daysThisWeek} of the last 7 days, ${words} in all${longest}.${more}`;
}

export function streakNote(count: number, startedToday: boolean): string {
  if (startedToday) return count > 1 ? `${count} days in a row.` : "Today is written.";
  return count > 0 ? `Write today to make it ${count + 1}.` : "A fresh start is one line away.";
}

export function changeNote(stats: DashboardStats): string {
  if (stats.change === null) return stats.weekWords ? "Your first week of words" : "Last 14 days";
  return stats.change >= 0 ? `Up ${stats.change}% on the week before` : `${Math.abs(stats.change)}% under the week before`;
}
