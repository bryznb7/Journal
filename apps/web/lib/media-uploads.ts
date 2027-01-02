import type { ApiClient } from "./api";
import { accountChanged } from "./autosave";
import { deleteMedia, listMedia, MediaError, newMediaId, openMedia, openMeta, SEAL_OVERHEAD, uploadMedia, type FetchBytes, type MediaItem, type MediaOwner, type Prepared } from "./media";
import type { Vault } from "./vault";

export type Upload = { id: string; userId: string; owner: MediaOwner; prepared: Prepared; preview: string; failure: string | null };

export type SavedUpload = { upload: Upload; item: MediaItem };

type Account = { userId: string; api: ApiClient; vault: Vault };

export const unconfirmedUpload = "Nowment couldn't check whether it was saved. Try again, or discard it and add it again.";

const unreachable = "Can't reach Nowment.";

const isUpload = (item: MediaItem, { id, prepared }: Upload) => item.id === id && item.kind === prepared.kind && item.bytes === prepared.file.size + SEAL_OVERHEAD;

async function storedUpload({ api, vault }: Account, upload: Upload, fetcher?: FetchBytes): Promise<MediaItem> {
  const { items } = await listMedia(api, upload.owner);
  const item = items.find((candidate) => isUpload(candidate, upload));
  if (!item) throw new MediaError(unconfirmedUpload);
  try {
    await openMedia(vault, item, await openMeta(vault, item), true, fetcher);
  } catch {
    throw new MediaError(unconfirmedUpload);
  }
  return item;
}

function failureText(error: unknown): string {
  if (error instanceof TypeError) return unreachable;
  return error instanceof Error && error.message ? error.message : "Something went wrong.";
}

export function createMediaUploads(fetcher?: FetchBytes) {
  let uploads: readonly Upload[] = [];
  let turn: Promise<void> = Promise.resolve();
  let sending: { id: string; stop: AbortController } | null = null;
  const accounts = new Map<string, Account>();
  const watchers = new Set<(saved?: SavedUpload) => void>();

  const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };

  const change = (next: readonly Upload[], saved?: SavedUpload) => {
    uploads = next;
    if (uploads.length > 0) window.addEventListener("beforeunload", warn);
    else window.removeEventListener("beforeunload", warn);
    for (const watcher of [...watchers]) watcher(saved);
  };

  const drop = (id: string, item?: MediaItem) => {
    const upload = uploads.find((candidate) => candidate.id === id);
    if (!upload) return;
    accounts.delete(id);
    change(uploads.filter((candidate) => candidate !== upload), item && { upload, item });
    URL.revokeObjectURL(upload.preview);
  };

  const fail = (id: string, error: unknown) => {
    const signedOut = (error as { status?: number } | null)?.status === 401;
    change(uploads.map((upload) => upload.failure === null && (upload.id === id || signedOut) ? { ...upload, failure: failureText(error) } : upload));
  };

  const sendNow = async (id: string) => {
    const upload = uploads.find((candidate) => candidate.id === id);
    const account = accounts.get(id);
    if (!upload || !account || upload.failure !== null) return;
    const stop = new AbortController();
    sending = { id, stop };
    try {
      if ((await account.api<{ id: string }>("/api/auth/me", { signal: stop.signal })).id !== account.userId) throw new Error(accountChanged);
      const item = await uploadMedia(account.api, account.vault, upload.owner, upload.prepared, id, stop.signal)
        .catch((error) => { if ((error as { code?: string }).code !== "media_exists") throw error; return storedUpload(account, upload, fetcher); });
      drop(id, item);
    } catch (error) {
      fail(id, error);
    }
  };

  const send = (id: string) => { turn = turn.then(() => sendNow(id), () => sendNow(id)); };

  return {
    list: () => uploads,
    watch(watcher: (saved?: SavedUpload) => void) {
      watchers.add(watcher);
      return () => { watchers.delete(watcher); };
    },
    add(account: Account, owner: MediaOwner, prepared: Prepared) {
      const id = newMediaId();
      accounts.set(id, account);
      change([...uploads, { id, userId: account.userId, owner, prepared, preview: URL.createObjectURL(prepared.thumb ?? prepared.file), failure: null }]);
      send(id);
    },
    retry(id: string) {
      change(uploads.map((upload) => upload.id === id ? { ...upload, failure: null } : upload));
      send(id);
    },
    discard(id: string) {
      const account = accounts.get(id);
      if (!account || uploads.find((upload) => upload.id === id)?.failure === null) return;
      drop(id);
      void deleteMedia(account.api, id).catch(() => {});
    },
    found(item: MediaItem) {
      if (!uploads.some((upload) => isUpload(item, upload))) return;
      if (sending?.id === item.id) sending.stop.abort();
      drop(item.id, item);
    },
    clear() { for (const upload of uploads) drop(upload.id); }
  };
}

export const mediaUploads = createMediaUploads();
