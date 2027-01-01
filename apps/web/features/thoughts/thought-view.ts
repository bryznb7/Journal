import { clockTime, localDateString, longDay } from "../../lib/dates";
import { isTagWord, parseTags, removeTag } from "../../lib/tags";
import type { Thought, ThoughtType } from "../../lib/types";

export type ThoughtFilters = { q: string; typeId: string; tag: string };

export function thoughtsHref(path: string, filters: ThoughtFilters): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.typeId) params.set("typeId", filters.typeId);
  if (filters.tag) params.set("tag", filters.tag);
  return `${path}${params.size ? `?${params}` : ""}`;
}

export function splitCapture(text: string): { title: string | null; content: string } {
  const trimmed = text.trim();
  const [first, ...rest] = trimmed.split(/\r?\n/);
  const title = first.trim();
  if (!title || [...title].length > 200) return { title: null, content: trimmed };
  return { title, content: rest.join("\n").trim() };
}

export function joinCapture(draft: { title: string | null; content: string }): string {
  return [draft.title ?? "", draft.content].filter((part) => part.trim()).join("\n");
}

export function thoughtTags(thought: Pick<Thought, "title" | "content">): string[] {
  return parseTags(`${thought.title ?? ""} ${thought.content}`);
}

export function rowText(text: string, shown: string[]): string {
  const hidden = new Set(shown.map((tag) => tag.toLowerCase()));
  const kept: string[] = [];
  let rest = text.trimEnd();
  for (;;) {
    let start = rest.length;
    while (start > 0 && !/\s/.test(rest[start - 1])) start -= 1;
    const word = rest.slice(start);
    if (!word || !isTagWord(word)) break;
    if (!hidden.has(word.slice(1).toLowerCase())) kept.unshift(word);
    rest = rest.slice(0, start).trimEnd();
  }
  return [rest, ...kept].filter(Boolean).join(" ");
}

const isTagLine = (line: string) => {
  const words = line.trim().split(/\s+/);
  return words[0] !== "" && words.every(isTagWord);
};

export function splitTagLine(content: string): { body: string; tagLine: string } {
  const lines = content.split("\n");
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end--;
  let start = end;
  while (start > 0 && isTagLine(lines[start - 1])) start--;
  if (start === end) return { body: content, tagLine: "" };
  const tagLine = lines.slice(start, end).flatMap((line) => line.trim().split(/\s+/)).join(" ");
  return { body: lines.slice(0, start).join("\n").trimEnd(), tagLine };
}

export function joinTagLine(body: string, tagLine: string): string {
  if (!tagLine) return body;
  const text = body.trimEnd();
  return text ? `${text}\n\n${tagLine}` : tagLine;
}

export function addTagToLine(tagLine: string, word: string): string | null {
  const tag = word.trim().replace(/^#/, "");
  if (!isTagWord(`#${tag}`)) return null;
  if (parseTags(tagLine).includes(tag.toLowerCase())) return tagLine;
  return tagLine ? `${tagLine} #${tag}` : `#${tag}`;
}

export function dropTag(parts: { title: string; body: string; tagLine: string }, tag: string) {
  return {
    title: removeTag(parts.title, tag),
    body: removeTag(parts.body, tag),
    tagLine: parts.tagLine.split(" ").filter((word) => word && parseTags(word)[0] !== tag).join(" ")
  };
}

const shiftDay = (date: string, days: number) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

export function dayHeading(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === shiftDay(today, -1)) return "Yesterday";
  return longDay(date, today);
}

export function createdLabel(createdAt: string, today: string): string {
  const created = new Date(createdAt);
  return `Created ${longDay(localDateString(created), today)}, ${clockTime(created)}`;
}

export function savedAtLabel(at: Date): string {
  return `Saved at ${clockTime(at)}`;
}

export function groupByDay(thoughts: Thought[], today: string): { date: string; heading: string; thoughts: Thought[] }[] {
  const groups: { date: string; heading: string; thoughts: Thought[] }[] = [];
  for (const thought of thoughts) {
    const date = localDateString(new Date(thought.updatedAt));
    const last = groups.at(-1);
    if (last?.date === date) last.thoughts.push(thought);
    else groups.push({ date, heading: dayHeading(date, today), thoughts: [thought] });
  }
  return groups;
}

export function filterCounts(thoughts: Thought[]): { types: Map<number | null, number>; tags: { tag: string; count: number }[] } {
  const types = new Map<number | null, number>();
  const tags = new Map<string, number>();
  for (const thought of thoughts) {
    types.set(thought.typeId, (types.get(thought.typeId) ?? 0) + 1);
    for (const tag of thoughtTags(thought)) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  }
  return { types, tags: [...tags].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)) };
}

const plural = (count: number) => `${count} ${count === 1 ? "thought" : "thoughts"}`;

export function countLine(count: number, filters: ThoughtFilters, type: ThoughtType | undefined): string {
  if (!filters.q && !filters.typeId && !filters.tag) return `${plural(count)}, newest first`;
  return [plural(count), type ? `in ${type.name}` : "", filters.tag ? `tagged #${filters.tag}` : "", filters.q ? `matching “${filters.q}”` : ""].filter(Boolean).join(" ");
}

export function endLine(count: number): string {
  return count === 1 ? "That is the only thought." : `That is all ${count} thoughts.`;
}

export function newestTypeId(thoughts: Thought[], types: ThoughtType[]): number | null {
  const newest = thoughts.reduce<Thought | null>((best, thought) => !best || thought.createdAt > best.createdAt ? thought : best, null);
  if (newest?.typeId != null && types.some((type) => type.id === newest.typeId)) return newest.typeId;
  return null;
}

export const newestFirst = (a: Thought, b: Thought) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : b.id - a.id);

export function upsertThought(thoughts: Thought[], saved: Thought): Thought[] {
  return [saved, ...thoughts.filter((thought) => thought.id !== saved.id)].sort(newestFirst);
}

const starterText: Record<string, string> = { gratitude: "Today I'm grateful for ", idea: "What if ", question: "I keep wondering " };

export function starters(types: ThoughtType[]): { typeId: number; name: string; text: string }[] {
  return types.flatMap((type) => {
    const text = starterText[type.name.trim().toLowerCase()];
    return text ? [{ typeId: type.id, name: type.name, text }] : [];
  });
}
