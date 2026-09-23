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

export function routeIdentity(pathname: string, query: string): string {
  return query ? `${pathname}?${query}` : pathname;
}

export function createSearchNavigation(
  focus: () => void,
  schedule: (callback: () => void) => number,
  cancelFrame: (frame: number) => void
) {
  let pending: string | null = null;
  let frame: number | null = null;
  const later = () => {
    if (frame !== null) cancelFrame(frame);
    frame = schedule(() => { frame = null; focus(); });
  };
  const cancel = () => {
    pending = null;
    if (frame !== null) cancelFrame(frame);
    frame = null;
  };
  return {
    select(target: string, current: string) {
      cancel();
      if (target === current) later();
      else pending = target;
    },
    changed(route: string) {
      const target = pending;
      cancel();
      if (target === route) later();
    },
    outside(type: string, dismiss: () => void) {
      dismiss();
      if (type === "pointerdown") cancel();
    },
    cancel
  };
}
