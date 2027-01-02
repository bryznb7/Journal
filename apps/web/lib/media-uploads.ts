import type { ApiClient } from "./api";
import { accountChanged } from "./autosave";
import { deviceUploadKey, deviceUploadKeys, forgetDeviceUpload, readDeviceUpload, saveDeviceUpload } from "./device-key";
import { deleteMedia, listMedia, MediaError, newMediaId, openMedia, openMeta, openSealedMedia, SEAL_OVERHEAD, sealMedia, uploadMedia, type FetchBytes, type MediaItem, type MediaOwner, type Prepared, type SealedMedia } from "./media";
import type { Vault } from "./vault";

export type Upload = { id: string; userId: string; owner: MediaOwner; prepared: Prepared; preview: string; failure: string | null };

export type SavedUpload = { upload: Upload; item: MediaItem };

type Account = { userId: string; api: ApiClient; vault: Vault };

type Kept = { id: string; owner: MediaOwner; sealed: SealedMedia };

type Device = { locks?: Pick<LockManager, "request">; idb?: Pick<IDBFactory, "open" | "deleteDatabase"> };

export const unconfirmedUpload = "Nowment couldn't check whether it was saved. Try again, or discard it and add it again.";

const SEND_LIMIT_MS = 5.5 * 60_000;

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

export function createMediaUploads(fetcher?: FetchBytes, device: Device = {}) {
  let uploads: readonly Upload[] = [];
  let turn: Promise<void> = Promise.resolve();
  let sending: { id: string; stop: AbortController } | null = null;
  let opening: Promise<void> = Promise.resolve();
  let lastAdded = 0;
  const ends = new Map<string, () => void>();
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
    if (sending?.id === id) sending.stop.abort();
    accounts.delete(id);
    ends.get(id)?.();
    ends.delete(id);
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
    const limit = setTimeout(() => stop.abort(new TypeError("The upload took too long.")), SEND_LIMIT_MS);
    sending = { id, stop };
    try {
      if ((await account.api<{ id: string }>("/api/auth/me", { signal: stop.signal })).id !== account.userId) throw new Error(accountChanged);
      const item = await uploadMedia(account.api, account.vault, upload.owner, upload.prepared, id, stop.signal)
        .catch((error) => { if ((error as { code?: string }).code !== "media_exists") throw error; return storedUpload(account, upload, fetcher); });
      drop(id, item);
    } catch (error) {
      fail(id, error);
    } finally {
      clearTimeout(limit);
    }
  };

  const send = (id: string) => { turn = turn.then(() => sendNow(id), () => sendNow(id)); };

  const enqueue = (account: Account, id: string, owner: MediaOwner, prepared: Prepared) => {
    const ended = new Promise<void>((resolve) => { ends.set(id, resolve); });
    accounts.set(id, account);
    change([...uploads, { id, userId: account.userId, owner, prepared, preview: URL.createObjectURL(prepared.thumb ?? prepared.file), failure: null }]);
    send(id);
    return ended;
  };

  const whileHeld = (key: string, work: () => Promise<void>) => {
    const locks = device.locks ?? (typeof navigator === "undefined" ? undefined : navigator.locks);
    locks?.request(`nowment-${key}`, work).catch(() => {});
  };

  const keep = ({ userId, vault }: Account, id: string, owner: MediaOwner, prepared: Prepared, ended: Promise<void>) => {
    lastAdded = Math.max(Date.now(), lastAdded + 1);
    const key = deviceUploadKey(Number(userId), lastAdded, id);
    whileHeld(key, async () => {
      const sealed = await sealMedia(vault, id, prepared);
      if (!accounts.has(id)) return;
      await saveDeviceUpload(key, { id, owner, sealed } satisfies Kept, device.idb);
      await ended;
      await forgetDeviceUpload(key, device.idb);
    });
  };

  const resumeKept = async (account: Account, key: string) => {
    const kept = await readDeviceUpload<Kept>(key, device.idb);
    if (!kept) return;
    const prepared = await openSealedMedia(account.vault, kept.id, kept.sealed);
    return { ended: enqueue(account, kept.id, kept.owner, prepared) };
  };

  return {
    list: () => uploads,
    watch(watcher: (saved?: SavedUpload) => void) {
      watchers.add(watcher);
      return () => { watchers.delete(watcher); };
    },
    add(account: Account, owner: MediaOwner, prepared: Prepared) {
      const id = newMediaId();
      keep(account, id, owner, prepared, enqueue(account, id, owner, prepared));
    },
    async resume(account: Account) {
      for (const key of await deviceUploadKeys(Number(account.userId), device.idb)) {
        whileHeld(key, async () => {
          const resumed = opening.then(() => resumeKept(account, key));
          opening = resumed.then(() => {}, () => {});
          const upload = await resumed;
          if (!upload) return;
          await upload.ended;
          await forgetDeviceUpload(key, device.idb);
        });
      }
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
      drop(item.id, item);
    },
    clear() { for (const upload of uploads) drop(upload.id); }
  };
}

export const mediaUploads = createMediaUploads();
