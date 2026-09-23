import type { Thought } from "./types";

export function thoughtLabel(thought: Pick<Thought, "title" | "content">): string {
  return thought.title?.trim() || thought.content.split(/\r?\n/).find((line) => line.trim())?.trim() || "Untitled thought";
}

type SearchItem = { date?: string; id?: number };

export function searchResultHref(group: "journal" | "thoughts" | "wishlist", item: SearchItem): string {
  if (group === "journal") return `/journal/${item.date}`;
  if (group === "thoughts") return `/thoughts/${item.id}`;
  return `/wishlist?item=${item.id}`;
}
