import { dayInZone } from "./dates";
import type { Place } from "./place";
import type { PlainBackup } from "./snapshot";
import { tagQuery } from "./tags";
import type { SearchResult, Thought, WishlistItem } from "./types";
import { UNCATEGORIZED } from "./vault";

export type LocalSearchFilters = { section: "journal" | "thoughts" | "wishlist" | null; from: string | null; timeZone: string; today: string };

const TOKEN = /[\p{L}\p{M}\p{N}]+/gu;
const MAX_QUERY = 200;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Matcher = { matches(...fields: (string | null)[]): boolean; rank(...fields: (string | null)[]): number };

function matcher(text: string): Matcher | null {
  const needle = text.trim().toLowerCase();
  const tokens = needle.match(TOKEN) ?? [];
  const words = (fields: (string | null)[]) => fields.flatMap((field) => (field ?? "").toLowerCase().match(TOKEN) ?? []);
  const prefixed = (all: string[]) => tokens.length > 0 && tokens.every((token) => all.some((word) => word.startsWith(token)));
  return {
    matches: (...fields) => fields.some((field) => (field ?? "").toLowerCase().includes(needle)) || prefixed(words(fields)),
    rank: (...fields) => {
      const all = words(fields);
      return tokens.length === 0 ? 0 : all.filter((word) => tokens.some((token) => word.startsWith(token))).length;
    }
  };
}

function tagMatcher(tag: string): (...fields: (string | null)[]) => boolean {
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_/&#])#${escape(tag)}(?![\\p{L}\\p{N}_-])`, "iu");
  return (...fields) => fields.some((field) => field !== null && pattern.test(field));
}

const label = (place: Place | null | undefined) => place?.label || null;

const localDay = (timestamp: string, timeZone: string) => dayInZone(Date.parse(timestamp), timeZone) ?? timestamp.slice(0, 10);

export function wishState(item: Pick<WishlistItem, "completedAt" | "droppedAt" | "startsOn" | "endsOn">, today: string): string {
  if (item.completedAt !== null) return "complete";
  if (item.droppedAt !== null) return "dropped";
  if (today < item.startsOn) return "upcoming";
  return today <= item.endsOn ? "active" : "overdue";
}

const newest = (a: { updatedAt: string }, b: { updatedAt: string }) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0);

export function searchJournal(journal: PlainBackup, query: string, filters: LocalSearchFilters): SearchResult {
  const empty: SearchResult = { journal: [], thoughts: [], wishlist: [], more: { journal: false, thoughts: false, wishlist: false } };
  const trimmed = query.trim();
  const tagged = tagQuery(trimmed);
  const rest = tagged ? tagged.rest : trimmed;
  if (Array.from(rest).length > MAX_QUERY || rest.includes("\0")) return empty;
  const text = rest ? matcher(rest) : null;
  const tag = tagged ? tagMatcher(tagged.tag) : null;
  if (!text && !tag) return empty;
  const section = tagged && filters.section === "wishlist" ? null : filters.section;
  const limit = section ? 50 : 10;
  const wanted = (name: "journal" | "thoughts" | "wishlist") => section === null || section === name;

  const days = !wanted("journal") ? [] : journal.dailyEntries
    .filter((entry) => (!filters.from || entry.date >= filters.from) && (!tag || tag(entry.content)) && (!text || text.matches(entry.content, label(entry.place))))
    .map((entry) => ({ entry, rank: text ? text.rank(entry.content, label(entry.place)) : 0 }))
    .sort((a, b) => b.rank - a.rank || newest(a.entry, b.entry) || (a.entry.date < b.entry.date ? 1 : -1))
    .map(({ entry }) => ({ date: entry.date, content: entry.content, createdAt: entry.createdAt, updatedAt: entry.updatedAt }));

  const typeNames = new Map(journal.thoughtTypes.map((type) => [type.id, type.name]));
  const thoughts: Thought[] = !wanted("thoughts") ? [] : journal.thoughts
    .map((thought) => ({ ...thought, typeName: thought.typeId === null ? UNCATEGORIZED : typeNames.get(thought.typeId) ?? UNCATEGORIZED }))
    .filter((thought) => (!filters.from || localDay(thought.createdAt, filters.timeZone) >= filters.from)
      && (!tag || tag(thought.title, thought.content))
      && (!text || text.matches(thought.title, thought.content, label(thought.place)) || (thought.typeId !== null && text.matches(thought.typeName))))
    .map((thought) => ({ thought, rank: text ? text.rank(thought.title, thought.content, label(thought.place)) : 0 }))
    .sort((a, b) => b.rank - a.rank || newest(a.thought, b.thought) || b.thought.id - a.thought.id)
    .map(({ thought }) => thought);

  const wishlist: WishlistItem[] = !wanted("wishlist") || tagged || !text ? [] : journal.wishlistItems
    .filter((item) => {
      const needle = rest.toLowerCase();
      return [item.title, item.notes, item.category].some((field) => field.toLowerCase().includes(needle));
    })
    .sort((a, b) => newest(a, b) || b.id - a.id)
    .map((item) => ({ ...item, state: wishState(item, filters.today) }));

  return {
    journal: days.slice(0, limit), thoughts: thoughts.slice(0, limit), wishlist: wishlist.slice(0, limit),
    more: { journal: days.length > limit, thoughts: thoughts.length > limit, wishlist: wishlist.length > limit }
  };
}

export function thoughtMatches(thought: Thought, query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const text = matcher(trimmed);
  return !!text && (text.matches(thought.title, thought.content, label(thought.place)) || (thought.typeId !== null && text.matches(thought.typeName)));
}
