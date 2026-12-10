import { isValidDate, MONTH_NAMES, shortDay } from "./dates";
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
  if (payload.completedAt && payload.droppedAt) throw new Error("A goal cannot be both done and set aside.");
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
  const saved = new Map<number, WishlistItem>();
  const base = (item: WishlistItem) => {
    const last = saved.get(item.id);
    return last && last.updatedAt > item.updatedAt ? last : item;
  };
  return (item: WishlistItem, changes: Partial<WishlistPayload>): Promise<WishlistItem> => {
    const previous = pending.get(item.id) ?? Promise.resolve(base(item));
    const next = previous.catch(() => base(item)).then((current) => write(item.id, wishlistUpdatePayload(current, changes)))
      .then((result) => { saved.set(item.id, result); return result; });
    pending.set(item.id, next);
    next.then(() => { if (pending.get(item.id) === next) pending.delete(item.id); },
      () => { if (pending.get(item.id) === next) pending.delete(item.id); });
    return next;
  };
}

const goalRank: Record<string, number> = { overdue: 0, active: 1, upcoming: 2 };

export function goalsInProgress(items: WishlistItem[]): WishlistItem[] {
  const key = (item: WishlistItem) => item.state === "upcoming" ? item.startsOn : item.endsOn;
  return items.filter((item) => wishlistMatchesFilter(item, "active")).sort((a, b) =>
    goalRank[a.state] - goalRank[b.state] || key(a).localeCompare(key(b)) || a.id - b.id);
}

export const wishlistFilters: { filter: WishlistFilter; label: string }[] = [
  { filter: "all", label: "All" },
  { filter: "active", label: "Working on" },
  { filter: "complete", label: "Done" },
  { filter: "dropped", label: "Set aside" }
];

export const wishlistStarters = ["Read more books", "Learn a skill", "Plan a trip"];

export type WishlistGroup = "active" | "complete" | "dropped";

export function wishlistGroup(item: WishlistItem): WishlistGroup {
  return item.state === "complete" ? "complete" : item.state === "dropped" ? "dropped" : "active";
}

export const wishlistGroupLabel: Record<WishlistGroup, string> = { active: "Working on", complete: "Done", dropped: "Set aside" };

export function wishlistEmptyText(filter: WishlistFilter): string {
  switch (filter) {
    case "active": return "Nothing on the go right now. Add a goal, or bring one back from Set aside.";
    case "complete": return "Nothing finished yet. Goals you mark complete land here.";
    case "dropped": return "Nothing set aside. Goals you set aside wait here until you bring them back.";
    default: return "No goals yet.";
  }
}

export function wishlistCountLine(filter: WishlistFilter, count: number, late = 0): string {
  const goals = `${count} goal${count === 1 ? "" : "s"}`;
  switch (filter) {
    case "active": return late ? `${goals}, ${late} past ${late === 1 ? "its" : "their"} end date` : `${goals}, soonest end first`;
    case "complete": return `${goals} finished, latest first`;
    case "dropped": return `${goals} set aside`;
    default: return goals;
  }
}

const byEnd = (a: WishlistItem, b: WishlistItem) => a.endsOn.localeCompare(b.endsOn) || a.startsOn.localeCompare(b.startsOn) || a.id - b.id;
const latest = (key: "completedAt" | "droppedAt") => (a: WishlistItem, b: WishlistItem) => (b[key] ?? "").localeCompare(a[key] ?? "") || a.id - b.id;

export function wishlistOrder(items: WishlistItem[], filter: WishlistFilter): WishlistItem[] {
  const group = (name: WishlistGroup) => items.filter((item) => wishlistGroup(item) === name);
  const working = group("active").sort(byEnd);
  const done = group("complete").sort(latest("completedAt"));
  const aside = group("dropped").sort(latest("droppedAt"));
  return filter === "active" ? working : filter === "complete" ? done : filter === "dropped" ? aside : [...working, ...done, ...aside];
}

export function clampProgress(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function stepProgress(value: number, delta: number): number {
  const size = Math.abs(delta);
  const next = delta > 0 ? Math.floor(value / size) * size + size : Math.ceil(value / size) * size - size;
  return clampProgress(next);
}

export const progressStep = 10;

const keySteps: Record<string, number> = { ArrowUp: progressStep, ArrowRight: progressStep, ArrowDown: -progressStep, ArrowLeft: -progressStep, PageUp: 25, PageDown: -25 };

export function progressForKey(value: number, key: string): number | null {
  if (key in keySteps) return stepProgress(value, keySteps[key]);
  return key === "Home" ? 0 : key === "End" ? 100 : null;
}

export function parseExactProgress(text: string): number | null {
  const trimmed = text.trim().replace(/%$/, "").trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value <= 100 ? value : null;
}

export function goalEndsOn(startsOn: string): string {
  if (!isValidDate(startsOn)) return startsOn;
  const [year, month, day] = startsOn.split("-").map(Number);
  const target = new Date(Date.UTC(year, month + 2, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}

export function newGoalDates(today: string): { startsOn: string; endsOn: string } {
  return { startsOn: today, endsOn: goalEndsOn(today) };
}

export function wishlistDate(date: string, today: string): string {
  return isValidDate(date) ? shortDay(date, today) : date;
}

export function wishlistFinishedText(completedAt: string | null): string {
  const at = completedAt ? new Date(completedAt) : null;
  return at && !Number.isNaN(at.getTime()) ? `Finished in ${MONTH_NAMES[at.getMonth()]} ${at.getFullYear()}` : "Finished";
}

export function wishlistSetAsideText(progress: number): string {
  return `Set aside at ${progress}%`;
}

export function wishlistMeta(item: WishlistItem, today: string): string {
  const category = item.category.trim();
  const from = wishlistDate(item.startsOn, today);
  return category && category !== "Uncategorized" ? `${category} · from ${from}` : `From ${from}`;
}

export function wishlistWhen(item: WishlistItem, today: string): string {
  switch (wishlistGroup(item)) {
    case "complete": return wishlistFinishedText(item.completedAt);
    case "dropped": return wishlistSetAsideText(item.progress);
    default: return `${item.state === "overdue" ? "Ended" : "Ends"} ${wishlistDate(item.endsOn, today)}`;
  }
}
