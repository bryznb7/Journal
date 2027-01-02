import { forgetOldKeys, moveOldKeys } from "./old-names";

const DB_NAME = "nowment-keys";
const STORE = "keys";

type Factory = Pick<IDBFactory, "open" | "deleteDatabase">;

const factory = (): Factory | null => (typeof indexedDB === "undefined" ? null : indexedDB);

function openDb(idb: Factory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const moves = new WeakMap<Factory, Promise<void>>();

function oldKeysMoved(idb: Factory): Promise<void> {
  const move = moves.get(idb) ?? moveOldKeys(idb, () => openDb(idb));
  moves.set(idb, move);
  return move;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest, idb = factory()): Promise<T | null> {
  if (!idb) return null;
  await oldKeysMoved(idb);
  const db = await openDb(idb);
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

const cache = new Map<number, Promise<CryptoKey | null>>();

export function loadDeviceKey(userId: number, idb = factory()): Promise<CryptoKey | null> {
  const cached = cache.get(userId);
  if (cached) return cached;
  const loaded = run<CryptoKey | undefined>("readonly", (store) => store.get(userId), idb)
    .then((key) => key ?? null)
    .catch(() => null);
  cache.set(userId, loaded);
  loaded.then((key) => { if (!key) cache.delete(userId); });
  return loaded;
}

export async function saveDeviceKey(userId: number, key: CryptoKey, idb = factory()): Promise<void> {
  cache.set(userId, Promise.resolve(key));
  await run("readwrite", (store) => store.put(key, userId), idb);
}

export async function forgetDeviceKey(userId: number, idb = factory()): Promise<void> {
  cache.delete(userId);
  await run("readwrite", (store) => store.delete(userId), idb).catch(() => undefined);
  await run("readwrite", (store) => store.delete(`snapshot:${userId}`), idb).catch(() => undefined);
  if (idb) await forgetOldKeys(idb, [userId, `snapshot:${userId}`]).catch(() => undefined);
}

const snapshotKey = (userId: number) => `snapshot:${userId}`;

export function readDeviceSnapshot<T>(userId: number, idb = factory()): Promise<T | null> {
  return run<T | undefined>("readonly", (store) => store.get(snapshotKey(userId)), idb).then((value) => value ?? null).catch(() => null);
}

export async function saveDeviceSnapshot(userId: number, value: unknown, idb = factory()): Promise<void> {
  await run("readwrite", (store) => store.put(value, snapshotKey(userId)), idb).catch(() => undefined);
}

export async function forgetDeviceSnapshot(userId: number, idb = factory()): Promise<void> {
  await run("readwrite", (store) => store.delete(snapshotKey(userId)), idb).catch(() => undefined);
}

const uploadPrefix = (userId: number) => `upload:${userId}:`;

export const deviceUploadKey = (userId: number, added: number, id: string) => `${uploadPrefix(userId)}${String(added).padStart(15, "0")}:${id}`;

export async function deviceUploadKeys(userId: number, idb = factory()): Promise<string[]> {
  const keys = await run<IDBValidKey[]>("readonly", (store) => store.getAllKeys(), idb).catch(() => null);
  return (keys ?? []).filter((key): key is string => typeof key === "string" && key.startsWith(uploadPrefix(userId))).sort();
}

export function readDeviceUpload<T>(key: string, idb = factory()): Promise<T | null> {
  return run<T | undefined>("readonly", (store) => store.get(key), idb).then((value) => value ?? null).catch(() => null);
}

export async function saveDeviceUpload(key: string, value: unknown, idb = factory()): Promise<void> {
  await run("readwrite", (store) => store.put(value, key), idb).catch(() => undefined);
}

export async function forgetDeviceUpload(key: string, idb = factory()): Promise<void> {
  await run("readwrite", (store) => store.delete(key), idb).catch(() => undefined);
}

export async function forgetDeviceUploads(userId: number, idb = factory()): Promise<void> {
  for (const key of await deviceUploadKeys(userId, idb)) await forgetDeviceUpload(key, idb);
}
