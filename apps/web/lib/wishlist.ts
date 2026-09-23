import type { WishlistItem } from "./types";

export type WishlistFilter = "all" | "active" | "complete" | "dropped";
export type WishlistPayload = Pick<WishlistItem, "title" | "notes" | "category" | "progress" | "startsOn" | "endsOn" | "completedAt" | "droppedAt">;

export function wishlistUpdatePayload(item: WishlistItem, changes: Partial<WishlistPayload>): WishlistPayload {
  const payload = {
    title: changes.title ?? item.title,
    notes: changes.notes ?? item.notes,
    category: changes.category ?? item.category,
    progress: changes.progress ?? item.progress,
    startsOn: changes.startsOn ?? item.startsOn,
    endsOn: changes.endsOn ?? item.endsOn,
    completedAt: changes.completedAt === undefined ? item.completedAt : changes.completedAt,
    droppedAt: changes.droppedAt === undefined ? item.droppedAt : changes.droppedAt
  };
  if (payload.completedAt && payload.droppedAt) throw new Error("A wish cannot be both completed and dropped.");
  return payload;
}

export function wishlistMatchesFilter(item: WishlistItem, filter: WishlistFilter): boolean {
  return filter === "all" || (filter === "active"
    ? item.state === "active" || item.state === "upcoming" || item.state === "overdue"
    : item.state === filter);
}
