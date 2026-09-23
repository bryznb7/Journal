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
