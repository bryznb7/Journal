import type { SearchResult, Thought } from "./types";

export function thoughtLabel(thought: Pick<Thought, "title" | "content">): string {
  return thought.title?.trim() || thought.content.split(/\r?\n/).find((line) => line.trim())?.trim() || "Untitled thought";
}

type SearchItem = { date?: string; id?: number };

export function searchResultHref(group: "journal" | "thoughts" | "wishlist", item: SearchItem): string {
  if (group === "journal") return `/journal/${item.date}`;
  if (group === "thoughts") return `/thoughts/${item.id}`;
  return `/wishlist?item=${item.id}`;
}

export type PaletteItem = {
  id: string;
  group: "Actions" | "Recent entries" | "Journal entries" | "Thoughts" | "Wishlist" | "Go to";
  title: string;
  detail?: string;
  href?: string;
  action?: "theme";
  section?: "journal" | "memories" | "thoughts" | "wishlist";
};

const sections: [string, string, PaletteItem["section"]][] = [
  ["Home", "/dashboard", undefined],
  ["Journal", "/journal", "journal"],
  ["Memories", "/memories", "memories"],
  ["Thoughts", "/thoughts", "thoughts"],
  ["Wishlist", "/wishlist", "wishlist"]
];

export function dayLabel(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

// Keeps the match visible in a one-line detail by starting up to 40 characters before it.
function snippet(text: string, query: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const range = highlightRange(flat, query);
  const start = range ? Math.max(0, range[0] - 40) : 0;
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + 160)}`;
}

export function highlightRange(text: string, query: string): [start: number, end: number] | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  const at = text.toLowerCase().indexOf(needle);
  return at < 0 ? null : [at, at + needle.length];
}

export function searchPaletteGroups(
  query: string,
  results: SearchResult | null,
  recentDates: string[],
  ctx: { todayWritten: boolean | null; dark: boolean; today: string }
): PaletteItem[] {
  const needle = query.trim().toLowerCase();
  const actions: PaletteItem[] = [
    { id: "a-write", group: "Actions", title: ctx.todayWritten ? "Keep writing today's entry" : "Write today's entry", href: `/journal/${ctx.today}`, section: "journal" },
    { id: "a-thought", group: "Actions", title: "Capture a thought", href: "/thoughts/new", section: "thoughts" },
    { id: "a-theme", group: "Actions", title: ctx.dark ? "Switch to light mode" : "Switch to dark mode", action: "theme" }
  ];
  const goTo: PaletteItem[] = sections.map(([title, href, section]) => ({ id: `g-${href}`, group: "Go to", title, href, section }));
  if (!needle) {
    const recent: PaletteItem[] = recentDates.slice(0, 3).map((date) => ({ id: `r-${date}`, group: "Recent entries", title: dayLabel(date), href: searchResultHref("journal", { date }), section: "journal" }));
    return [...actions, ...recent, ...goTo];
  }
  const matches: PaletteItem[] = [
    ...(results?.journal ?? []).slice(0, 5).map((entry): PaletteItem => ({ id: `e-${entry.date}`, group: "Journal entries", title: dayLabel(entry.date), detail: snippet(entry.content, query), href: searchResultHref("journal", entry), section: "journal" })),
    ...(results?.thoughts ?? []).slice(0, 4).map((item): PaletteItem => ({ id: `t-${item.id}`, group: "Thoughts", title: thoughtLabel(item), detail: item.typeName, href: searchResultHref("thoughts", item), section: "thoughts" })),
    ...(results?.wishlist ?? []).slice(0, 3).map((item): PaletteItem => ({ id: `w-${item.id}`, group: "Wishlist", title: item.title, detail: `${item.progress}% done`, href: searchResultHref("wishlist", item), section: "wishlist" }))
  ];
  return [...matches, ...[...actions, ...goTo].filter((item) => item.title.toLowerCase().includes(needle))];
}
