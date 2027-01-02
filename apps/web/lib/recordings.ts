import { checkAccount, type ApiClient } from "./api";
import { extensionFor, listMedia, newMediaId, SEAL_OVERHEAD, uploadMedia, type MediaItem, type MediaOwner, type Prepared } from "./media";
import type { Vault } from "./vault";

export type Recording = { id: string; userId: string; owner: MediaOwner; prepared: Prepared; failure: string | null };

export type SavedRecording = { recording: Recording; item: MediaItem };

type Account = { userId: string; api: ApiClient; vault: Vault };

const SEND_LIMIT_MS = 5.5 * 60_000;

function failureText(error: unknown): string {
  if (error instanceof TypeError) return "Can't reach Nowment.";
  if (error instanceof DOMException && error.name === "TimeoutError") return "Sending it took too long.";
  return error instanceof Error && error.message ? error.message : "Something went wrong.";
}

export function recordingFileName({ owner, prepared }: Recording): string {
  return `recording-${"date" in owner ? owner.date : `thought-${owner.thoughtId}`}.${extensionFor(prepared.meta.type)}`;
}

export function createRecordings(check: (userId: string) => Promise<void> = checkAccount, limit = SEND_LIMIT_MS) {
  let recordings: readonly Recording[] = [];
  const accounts = new Map<string, Account>();
  const watchers = new Set<(saved?: SavedRecording) => void>();
  const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };

  const change = (next: readonly Recording[], saved?: SavedRecording) => {
    recordings = next;
    if (recordings.length > 0) window.addEventListener("beforeunload", warn);
    else window.removeEventListener("beforeunload", warn);
    for (const watcher of [...watchers]) watcher(saved);
  };

  const drop = (id: string, item?: MediaItem) => {
    const recording = recordings.find((candidate) => candidate.id === id);
    if (!recording) return;
    accounts.delete(id);
    change(recordings.filter((candidate) => candidate !== recording), item && { recording, item });
  };

  const setFailure = (id: string, failure: string | null) => change(recordings.map((recording) => recording.id === id ? { ...recording, failure } : recording));

  const send = async ({ id, owner, prepared }: Recording, { userId, api, vault }: Account, again: boolean) => {
    try {
      if (again) await check(userId);
      const signal = AbortSignal.timeout(limit);
      const item = await uploadMedia((path, init) => api(path, { ...init, signal }), vault, owner, prepared, id).catch(async (error) => {
        if ((error as { code?: unknown } | null)?.code !== "media_exists") throw error;
        const stored = (await listMedia(api, owner)).items.find((candidate) => candidate.id === id && candidate.bytes === prepared.file.size + SEAL_OVERHEAD);
        if (!stored) throw error;
        return stored;
      });
      drop(id, item);
    } catch (error) {
      setFailure(id, failureText(error));
    }
  };

  return {
    list: () => recordings,
    watch(watcher: (saved?: SavedRecording) => void) { watchers.add(watcher); return () => { watchers.delete(watcher); }; },
    add(account: Account, owner: MediaOwner, prepared: Prepared): Promise<void> {
      const recording: Recording = { id: newMediaId(), userId: account.userId, owner, prepared, failure: null };
      accounts.set(recording.id, account);
      change([...recordings, recording]);
      return send(recording, account, false);
    },
    retry(id: string): Promise<void> {
      const recording = recordings.find((candidate) => candidate.id === id);
      const account = accounts.get(id);
      if (!recording || !account || recording.failure === null) return Promise.resolve();
      setFailure(id, null);
      return send(recording, account, true);
    },
    discard: (id: string) => drop(id),
    clear() { accounts.clear(); change([]); }
  };
}

export const recordings = createRecordings();
