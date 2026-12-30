import { dayMonth } from "./dates";
import { forgetOldUser, oldDraftPrefixes } from "./old-names";
import { forgetThemeSaver } from "./theme";
import { isThoughtId } from "./thoughts";

type KeyStorage =Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
type ValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function userDraftKeys(storage: KeyStorage, userId: string): string[] {
  const prefixes = [`nowment:${userId}:journal:`, `nowment:${userId}:thought:`, ...oldDraftPrefixes(userId)];
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && prefixes.some((prefix) => key.startsWith(prefix))) keys.push(key);
  }
  return keys;
}

export function pendingDraftLinks(keys: string[], userId: string, today: string): { href: string; label: string }[] {
  const links: { href: string; label: string }[] = [];
  for (const key of keys) {
    if (key.endsWith(":base") || key.endsWith(":created")) continue;
    const journal = key.startsWith(`nowment:${userId}:journal:`) && key.slice(`nowment:${userId}:journal:`.length);
    const thought = key.startsWith(`nowment:${userId}:thought:`) && key.slice(`nowment:${userId}:thought:`.length);
    if (journal && /^\d{4}-\d{2}-\d{2}$/.test(journal)) {
      const date = new Date(`${journal}T00:00:00Z`);
      if (!Number.isNaN(date.getTime())) links.push({ href: `/journal/${journal}`, label: `Journal, ${dayMonth(journal, today)}` });
    } else if (thought === "new") {
      links.push({ href: "/thoughts/new", label: "New thought" });
    } else if (thought && isThoughtId(thought)) {
      links.push({ href: `/thoughts/${thought}`, label: `Thought ${thought}` });
    }
  }
  return links;
}

export function restoredDraftState(storedBase: string | null, serverUpdatedAt: string | null, serverContent?: string): "resume" | "conflict" {
  if (storedBase === null) return serverContent !== undefined && serverContent.trim() === "" ? "resume" : "conflict";
  return storedBase === (serverUpdatedAt ?? "") ? "resume" : "conflict";
}

export const OFFLINE_USER_KEY = "nowment:offline-user";

export function rememberOfflineUser(storage: ValueStorage, userId: string): void {
  if (/^\d+$/.test(userId)) storage.setItem(OFFLINE_USER_KEY, userId);
}

export function forgetOfflineUser(storage: ValueStorage): void {
  storage.removeItem(OFFLINE_USER_KEY);
  forgetThemeSaver(storage);
  forgetOldUser(storage);
}

export function adoptSessionDraft(key: string, from: ValueStorage, to: ValueStorage): void {
  const value = from.getItem(key);
  if (value === null) return;
  const existing = to.getItem(key);
  if (existing === null) to.setItem(key, value);
  else if (existing !== value) return;
  from.removeItem(key);
}

export function removeDraft(storage: ValueStorage, draftKey: string): void {
  for (const key of [draftKey, `${draftKey}:base`, `${draftKey}:created`]) storage.removeItem(key);
}

export async function signOutDevice(request: typeof fetch, storage: KeyStorage, userId: string): Promise<void> {
  const failure = new Error("Could not sign out. Check your connection and try again.");
  let response: Response;
  try {
    response = await request("/api/auth/sign-out", { method: "POST" });
  } catch {
    throw failure;
  }
  if (!response.ok && response.status !== 401) throw failure;
  for (const key of userDraftKeys(storage, userId)) storage.removeItem(key);
  forgetOfflineUser(storage);
}
