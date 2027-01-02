"use client";

import { useNowment } from "./app-shell";
import { parseTags } from "../lib/tags";

export function TagList({ text }: { text: string }) {
  const { openSearch } = useNowment();
  const tags = parseTags(text);
  if (!tags.length) return null;
  return <span className="tag-list">{tags.map((tag) => <button key={tag} type="button" className="tag" aria-label={`Search for #${tag}`} onClick={(event) => openSearch(`#${tag}`, event.currentTarget)}><span className="chip">#{tag}</span></button>)}</span>;
}
