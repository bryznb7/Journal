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

export function wishlistUpsert(items: WishlistItem[], saved: WishlistItem): WishlistItem[] {
  return [...items.filter((item) => item.id !== saved.id), saved].sort((a, b) =>
    a.startsOn.localeCompare(b.startsOn) || a.endsOn.localeCompare(b.endsOn) || a.id - b.id);
}

export function wishlistRemove(items: WishlistItem[], id: number): WishlistItem[] {
  return items.filter((item) => item.id !== id);
}

export function wishlistQueryAction(newParam: string | null, itemParam: string | null, items: WishlistItem[] | null): { focusId: string; openNew: boolean } | null {
  if (newParam !== null) return { focusId: newParam === "1" ? "add" : "", openNew: newParam === "1" };
  if (itemParam === null) return null;
  const id = /^(?:[1-9]\d*)$/.test(itemParam) && Number.isSafeInteger(Number(itemParam)) ? Number(itemParam) : null;
  if (id !== null && !items) return null;
  return { focusId: id !== null && items?.some((item) => item.id === id) ? `wishlist-item-${id}` : "wishlist-filter-all", openNew: false };
}

export function createWishlistItemWriter(write: (id: number, payload: WishlistPayload) => Promise<WishlistItem>) {
  const pending = new Map<number, Promise<WishlistItem>>();
  return (item: WishlistItem, changes: Partial<WishlistPayload>): Promise<WishlistItem> => {
    const previous = pending.get(item.id) ?? Promise.resolve(item);
    const next = previous.catch(() => item).then((current) => write(item.id, wishlistUpdatePayload(current, changes)));
    pending.set(item.id, next);
    next.then(() => { if (pending.get(item.id) === next) pending.delete(item.id); },
      () => { if (pending.get(item.id) === next) pending.delete(item.id); });
    return next;
  };
}

export type GoalTone = "ok" | "warn" | "bad" | "neutral";

export function goalStatus(item: WishlistItem, today: string): { label: string; tone: GoalTone } {
  switch (item.state) {
    case "complete": return { label: "Completed", tone: "ok" };
    case "overdue": return { label: "Overdue", tone: "bad" };
    case "dropped": return { label: "Dropped", tone: "neutral" };
    case "upcoming": return {
      label: `Starts ${new Date(`${item.startsOn}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`,
      tone: "neutral"
    };
    case "active": {
      const start = Date.parse(item.startsOn);
      const span = Date.parse(item.endsOn) - start;
      const expected = span > 0 ? Math.min(100, Math.max(0, (Date.parse(today) - start) / span * 100)) : 0;
      return item.progress + 10 >= expected ? { label: "On track", tone: "ok" } : { label: "Behind", tone: "warn" };
    }
    default: return { label: item.state, tone: "neutral" };
  }
}

const goalRank: Record<string, number> = { overdue: 0, active: 1, upcoming: 2 };

// `today` is part of the planned signature; ordering uses server state, not the clock.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function goalsInProgress(items: WishlistItem[], _today: string): WishlistItem[] {
  const key = (item: WishlistItem) => item.state === "upcoming" ? item.startsOn : item.endsOn;
  return items.filter((item) => wishlistMatchesFilter(item, "active")).sort((a, b) =>
    goalRank[a.state] - goalRank[b.state] || key(a).localeCompare(key(b)) || a.id - b.id);
}

export function wishlistEmptyText(total: number) { return total ? "No items in this view." : "No wishlist items yet. Use Add item to save something you'd like to do, see or own."; }
