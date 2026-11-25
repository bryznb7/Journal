import { isThoughtId } from "./thoughts";

export type KeyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
type ValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const dateLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function userDraftKeys(storage: KeyStorage, userId: string): string[] {
  const prefixes = [`daybook:${userId}:journal:`, `daybook:${userId}:thought:`];
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && prefixes.some((prefix) => key.startsWith(prefix))) keys.push(key);
  }
  return keys;
}

export function pendingDraftLinks(keys: string[], userId: string): { href: string; label: string }[] {
  const links: { href: string; label: string }[] = [];
  for (const key of keys) {
    if (key.endsWith(":base") || key.endsWith(":created")) continue;
    const journal = key.startsWith(`daybook:${userId}:journal:`) && key.slice(`daybook:${userId}:journal:`.length);
    const thought = key.startsWith(`daybook:${userId}:thought:`) && key.slice(`daybook:${userId}:thought:`.length);
    if (journal && /^\d{4}-\d{2}-\d{2}$/.test(journal)) {
      const date = new Date(`${journal}T00:00:00Z`);
      if (!Number.isNaN(date.getTime())) links.push({ href: `/journal/${journal}`, label: `Journal, ${dateLabel.format(date)}` });
    } else if (thought === "new") {
      links.push({ href: "/thoughts/new", label: "New thought" });
    } else if (thought && isThoughtId(thought)) {
      links.push({ href: `/thoughts/${thought}`, label: `Thought ${thought}` });
    }
  }
  return links;
}

// A draft with no :base was written where the server copy was unknown: on public/offline.html, which writes the
// same key. It resumes only onto a blank day, so it can never replace saved text without the user choosing.
export function restoredDraftState(storedBase: string | null, serverUpdatedAt: string | null, serverContent?: string): "resume" | "conflict" {
  if (storedBase === null) return serverContent !== undefined && serverContent.trim() === "" ? "resume" : "conflict";
  return storedBase === (serverUpdatedAt ?? "") ? "resume" : "conflict";
}

// The account last confirmed signed in on this device, so public/offline.js can write today's entry into that
// account's draft key on an offline cold start. It holds only the numeric id and goes at sign-out and account deletion.
export const OFFLINE_USER_KEY = "daybook:offline-user";

export function rememberOfflineUser(storage: ValueStorage, userId: string): void {
  if (/^\d+$/.test(userId)) storage.setItem(OFFLINE_USER_KEY, userId);
}

export function forgetOfflineUser(storage: ValueStorage): void {
  storage.removeItem(OFFLINE_USER_KEY);
}

// Copies a pre-migration sessionStorage draft into localStorage without ever overwriting a different value.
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
  // Collect first: removal shifts key(i).
  for (const key of userDraftKeys(storage, userId)) storage.removeItem(key);
  forgetOfflineUser(storage);
}
