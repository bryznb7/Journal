import { dayInZone } from "./dates";
import type { Place } from "./place";
import type { PlainBackup } from "./snapshot";
import { tagQuery } from "./tags";
import type { SearchResult, Thought, WishlistItem } from "./types";
import { UNCATEGORIZED } from "./vault";
import { markWords, WORDS, wordIndexBuilder, type Vocabulary } from "./word-index";

export type LocalSearchFilters = { section: "journal" | "thoughts" | "wishlist" | null; from: string | null; timeZone: string; today: string };

const MAX_QUERY = 200;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matcher(text: string): (...fields: (string | null)[]) => boolean {
  const needle = text.trim().toLowerCase();
  const tokens = needle.match(WORDS) ?? [];
  const words = (fields: (string | null)[]) => fields.flatMap((field) => (field ?? "").toLowerCase().match(WORDS) ?? []);
  const prefixed = (all: string[]) => tokens.length > 0 && tokens.every((token) => all.some((word) => word.startsWith(token)));
  return (...fields) => fields.some((field) => (field ?? "").toLowerCase().includes(needle)) || prefixed(words(fields));
}

function tagMatcher(tag: string): (...fields: (string | null)[]) => boolean {
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_/&#])#${escape(tag)}(?![\\p{L}\\p{N}_-])`, "iu");
  return (...fields) => fields.some((field) => field !== null && field.includes("#") && pattern.test(field));
}

const label = (place: Place | null | undefined) => place?.label || null;

const dayFields = (entry: PlainBackup["dailyEntries"][number]) => [entry.content, label(entry.place)];
const thoughtFields = (thought: PlainBackup["thoughts"][number]) => [thought.title, thought.content, label(thought.place)];

const localDay = (timestamp: string, timeZone: string) => dayInZone(Date.parse(timestamp), timeZone) ?? timestamp.slice(0, 10);

const TWO_DAYS = 2 * 86_400_000;

function createdSince(from: string, timeZone: string): (timestamp: string) => boolean {
  const start = Date.parse(from);
  return (timestamp) => {
    const gap = Date.parse(timestamp) - start;
    return Math.abs(gap) > TWO_DAYS ? gap > 0 : localDay(timestamp, timeZone) >= from;
  };
}

export function wishState(item: Pick<WishlistItem, "completedAt" | "droppedAt" | "startsOn" | "endsOn">, today: string): string {
  if (item.completedAt !== null) return "complete";
  if (item.droppedAt !== null) return "dropped";
  if (today < item.startsOn) return "upcoming";
  return today <= item.endsOn ? "active" : "overdue";
}

const newest = (a: { updatedAt: string }, b: { updatedAt: string }) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0);

export type SearchIndex = { journal: PlainBackup; vocabulary: Vocabulary; days: Uint32Array[]; thoughts: Uint32Array[] };

const SLICE_MS = 10;
const indexes = new WeakMap<PlainBackup, Promise<SearchIndex>>();

const nextTask = () => new Promise<void>((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(null);
});

async function buildIndex(journal: PlainBackup): Promise<SearchIndex> {
  const builder = wordIndexBuilder();
  await nextTask();
  let sliceEnds = performance.now() + SLICE_MS;
  const wordsOf = async <T>(items: T[], fields: (item: T) => (string | null)[]) => {
    const words: Uint32Array[] = [];
    for (const item of items) {
      if (performance.now() >= sliceEnds) {
        await nextTask();
        sliceEnds = performance.now() + SLICE_MS;
      }
      words.push(builder.add(...fields(item)));
    }
    return words;
  };
  const days = await wordsOf(journal.dailyEntries, dayFields);
  const thoughts = await wordsOf(journal.thoughts, thoughtFields);
  await nextTask();
  return { journal, vocabulary: builder.finish(), days, thoughts };
}

export function indexJournal(journal: PlainBackup): Promise<SearchIndex> {
  const ready = indexes.get(journal) ?? buildIndex(journal);
  indexes.set(journal, ready);
  return ready;
}

type Ranker = (words: Uint32Array, fields: (string | null)[], keep?: boolean) => number | null;

function ranker(vocabulary: Vocabulary, text: string): Ranker {
  const needle = text.trim().toLowerCase();
  const { starting, holding, all, tokens, exact } = markWords(vocabulary, needle);
  const oneWord = tokens.length === 1 && tokens[0] === needle;
  const matches = matcher(text);
  return (words, fields, keep = false) => {
    let started = 0, held = 0, rank = 0;
    for (let index = 0; index < words.length; index++) {
      const word = words[index];
      held |= holding[word];
      if (starting[word] !== 0) { started |= starting[word]; rank++; }
    }
    if (keep) return rank;
    if (oneWord) return held === all ? rank : null;
    const startsAll = tokens.length > 0 && started === all;
    if (exact && startsAll) return rank;
    if (held !== all && !startsAll) return null;
    const found = exact ? fields.some((field) => (field ?? "").toLowerCase().includes(needle)) : matches(...fields);
    return found ? rank : null;
  };
}

export function searchJournal({ journal, vocabulary, ...words }: SearchIndex, query: string, filters: LocalSearchFilters): SearchResult {
  const empty: SearchResult = { journal: [], thoughts: [], wishlist: [], more: { journal: false, thoughts: false, wishlist: false } };
  const trimmed = query.trim();
  const tagged = tagQuery(trimmed);
  const rest = tagged ? tagged.rest : trimmed;
  if (Array.from(rest).length > MAX_QUERY || rest.includes("\0")) return empty;
  const tag = tagged ? tagMatcher(tagged.tag) : null;
  if (!rest && !tag) return empty;
  const rankOf: Ranker = rest ? ranker(vocabulary, rest) : () => 0;
  const section = tagged && filters.section === "wishlist" ? null : filters.section;
  const limit = section ? 50 : 10;
  const wanted = (name: "journal" | "thoughts" | "wishlist") => section === null || section === name;

  const days = !wanted("journal") ? [] : journal.dailyEntries
    .flatMap((entry, index) => {
      if ((filters.from && entry.date < filters.from) || (tag && !tag(entry.content))) return [];
      const rank = rankOf(words.days[index], dayFields(entry));
      return rank === null ? [] : [{ entry, rank }];
    })
    .sort((a, b) => b.rank - a.rank || newest(a.entry, b.entry) || (a.entry.date < b.entry.date ? 1 : -1));

  const typeNames = new Map(journal.thoughtTypes.map((type) => [type.id, type.name]));
  const typeName = (typeId: number | null) => typeId === null ? UNCATEGORIZED : typeNames.get(typeId) ?? UNCATEGORIZED;
  const inName = rest ? matcher(rest) : () => false;
  const matchingNames = new Set([...typeNames.values(), UNCATEGORIZED].filter((name) => inName(name)));
  const recent = filters.from ? createdSince(filters.from, filters.timeZone) : () => true;
  const thoughts = !wanted("thoughts") ? [] : journal.thoughts
    .flatMap((thought, index) => {
      if (!recent(thought.createdAt) || (tag && !tag(thought.title, thought.content))) return [];
      const rank = rankOf(words.thoughts[index], thoughtFields(thought), thought.typeId !== null && matchingNames.has(typeName(thought.typeId)));
      if (rank === null) return [];
      return [{ thought, rank }];
    })
    .sort((a, b) => b.rank - a.rank || newest(a.thought, b.thought) || b.thought.id - a.thought.id);

  const wishlist: WishlistItem[] = !wanted("wishlist") || tagged ? [] : journal.wishlistItems
    .filter((item) => {
      const needle = rest.toLowerCase();
      return [item.title, item.notes, item.category].some((field) => field.toLowerCase().includes(needle));
    })
    .sort((a, b) => newest(a, b) || b.id - a.id)
    .map((item) => ({ ...item, state: wishState(item, filters.today) }));

  return {
    journal: days.slice(0, limit).map(({ entry }) => ({ date: entry.date, content: entry.content, createdAt: entry.createdAt, updatedAt: entry.updatedAt })),
    thoughts: thoughts.slice(0, limit).map(({ thought }): Thought => ({ ...thought, typeName: typeName(thought.typeId) })),
    wishlist: wishlist.slice(0, limit),
    more: { journal: days.length > limit, thoughts: thoughts.length > limit, wishlist: wishlist.length > limit }
  };
}

export function thoughtMatches(thought: Thought, query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const matches = matcher(trimmed);
  return matches(thought.title, thought.content, label(thought.place)) || (thought.typeId !== null && matches(thought.typeName));
}
