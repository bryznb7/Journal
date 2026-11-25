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
  return {
    items,
    groups,
    firstNewDay: next.find((item) => item.occurredOn !== existing.at(-1)?.occurredOn)?.occurredOn ?? null,
    firstNewFocus
  };
}

export function yearsAgoLabel(occurredOn: string, today: string): string {
  if (occurredOn === today) return "Today";
  const years = Number(today.slice(0, 4)) - Number(occurredOn.slice(0, 4)) - (today.slice(5) < occurredOn.slice(5) ? 1 : 0);
  if (years >= 1) return years === 1 ? "One year ago" : `${years} years ago`;
  // The day heading beside this label already gives the full date, so the first year reads as a distance.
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
