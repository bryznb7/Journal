import { longDay } from "./dates";
import { markdownToPlain } from "./markdown";
import { tagQuery } from "./tags";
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
  action?: "theme" | "section";
  filter?: "journal" | "thoughts" | "wishlist";
  section?: "journal" | "memories" | "thoughts" | "wishlist";
};

const sections: [string, string, PaletteItem["section"]][] = [
  ["Home", "/dashboard", undefined],
  ["Journal", "/journal", "journal"],
  ["Memories", "/memories", "memories"],
  ["Thoughts", "/thoughts", "thoughts"],
  ["Wishlist", "/wishlist", "wishlist"]
];

const SNIPPET_LEAD = 30;
const SNIPPET_LENGTH = 140;

export function searchSnippet(text: string, query: string): string {
  const flat = markdownToPlain(text).replace(/\s+/g, " ").trim();
  const range = highlightRange(flat, query);
  const word = range ? flat.lastIndexOf(" ", range[0] - 1) + 1 : 0;
  const start = word > SNIPPET_LEAD ? flat.indexOf(" ", word - SNIPPET_LEAD) + 1 : 0;
  let end = flat.length;
  if (end - start > SNIPPET_LENGTH) {
    const cut = flat.lastIndexOf(" ", start + SNIPPET_LENGTH);
    end = cut > Math.max(start, range?.[1] ?? 0) ? cut : start + SNIPPET_LENGTH;
  }
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

export function highlightRange(text: string, query: string): [start: number, end: number] | null {
  const whole = query.trim().toLowerCase();
  if (!whole) return null;
  const tokens = whole.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [whole];
  const lower = text.toLowerCase();
  let best: [number, number] | null = null;
  for (const token of tokens) {
    const at = lower.indexOf(token);
    if (at >= 0 && (!best || at < best[0])) best = [at, at + token.length];
  }
  return best;
}

type SearchFilters ={ section: "journal" | "thoughts" | "wishlist" | null; from: string | null; timeZone: string };

export function searchSection(query: string, section: SearchFilters["section"]): SearchFilters["section"] {
  return section === "wishlist" && tagQuery(query) ? null : section;
}

export function searchRequestPath(query: string, filters: SearchFilters): string {
  const tagged = tagQuery(query);
  const section = searchSection(query, filters.section);
  const params = new URLSearchParams();
  if (tagged) params.set("tag", tagged.tag);
  if (!tagged || tagged.rest) params.set("q", tagged ? tagged.rest : query);
  if (section) params.set("section", section);
  if (filters.from && section !== "wishlist") {
    params.set("from", filters.from);
    params.set("timeZone", filters.timeZone);
  }
  return `/api/search?${params}`;
}

export function searchPaletteGroups(
  query: string,
  results: SearchResult | null,
  recentDates: string[],
  ctx: { todayWritten: boolean | null; dark: boolean; today: string; section?: PaletteItem["filter"] | null }
): PaletteItem[] {
  const needle = query.trim().toLowerCase();
  const actions: PaletteItem[] = [
    { id: "a-write", group: "Actions", title: ctx.todayWritten ? "Keep writing today's entry" : "Write today's entry", href: `/journal/${ctx.today}`, section: "journal" },
    { id: "a-thought", group: "Actions", title: "Capture a thought", href: "/thoughts/new", section: "thoughts" },
    { id: "a-theme", group: "Actions", title: ctx.dark ? "Switch to light mode" : "Switch to dark mode", action: "theme" }
  ];
  const goTo: PaletteItem[] = sections.map(([title, href, section]) => ({ id: `g-${href}`, group: "Go to", title, href, section }));
  if (!needle) {
    const recent: PaletteItem[] = recentDates.slice(0, 3).map((date) => ({ id: `r-${date}`, group: "Recent entries", title: longDay(date, ctx.today), href: searchResultHref("journal", { date }), section: "journal" }));
    return [...actions, ...recent, ...goTo];
  }
  const section = ctx.section ?? null;
  const caps = section ? { journal: 50, thoughts: 50, wishlist: 50 } : { journal: 5, thoughts: 4, wishlist: 3 };
  const showAll = (group: PaletteItem["group"], filter: NonNullable<PaletteItem["filter"]>, length: number): PaletteItem[] =>
    !section && (length > caps[filter] || results?.more?.[filter]) ? [{ id: `s-${filter}`, group, title: `Show all ${filter} results`, action: "section", filter }] : [];
  const journal = results?.journal ?? [];
  const thoughts = results?.thoughts ?? [];
  const wishlist = results?.wishlist ?? [];
  const matches: PaletteItem[] = [
    ...(section && section !== "journal" ? [] : journal.slice(0, caps.journal).map((entry): PaletteItem => ({ id: `e-${entry.date}`, group: "Journal entries", title: longDay(entry.date, ctx.today), detail: searchSnippet(entry.content, query), href: searchResultHref("journal", entry), section: "journal" }))),
    ...showAll("Journal entries", "journal", journal.length),
    ...(section && section !== "thoughts" ? [] : thoughts.slice(0, caps.thoughts).map((item): PaletteItem => ({ id: `t-${item.id}`, group: "Thoughts", title: thoughtLabel(item), detail: item.typeName, href: searchResultHref("thoughts", item), section: "thoughts" }))),
    ...showAll("Thoughts", "thoughts", thoughts.length),
    ...(section && section !== "wishlist" ? [] : wishlist.slice(0, caps.wishlist).map((item): PaletteItem => ({ id: `w-${item.id}`, group: "Wishlist", title: item.title, detail: `${item.progress}% done`, href: searchResultHref("wishlist", item), section: "wishlist" }))),
    ...showAll("Wishlist", "wishlist", wishlist.length)
  ];
  return [...matches, ...[...actions, ...goTo].filter((item) => item.title.toLowerCase().includes(needle))];
}
