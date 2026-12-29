export const OLD_SESSION_COOKIE = "daybook_session";

export const moveOldStorage = `for (const area of ["localStorage", "sessionStorage"]) {
  try {
    const storage = globalThis[area];
    const renamed = (key) => "nowment:" + key.slice("daybook:".length);
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key) => key?.startsWith("daybook:"));
    const draftOf = (key) => /^(daybook:[^:]+:(?:journal|thought):[^:]+)(?::base|:created)?$/.exec(key)?.[1];
    for (const name of new Set(keys.map((key) => draftOf(key) ?? key))) {
      const group = draftOf(name) ? [name, name + ":base", name + ":created"] : [name];
      const taken = group.some((key) => storage.getItem(renamed(key)) !== null);
      if (taken && draftOf(name)) continue;
      const held = taken ? [] : group.filter((key) => storage.getItem(key) !== null);
      try {
        for (const key of held) storage.setItem(renamed(key), storage.getItem(key));
      } catch {
        for (const key of held) storage.removeItem(renamed(key));
        continue;
      }
      for (const key of group) storage.removeItem(key);
    }
  } catch {}
}`;

export const oldDraftPrefixes = (userId: string) => [`daybook:${userId}:journal:`, `daybook:${userId}:thought:`];

export function forgetOldUser(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem("daybook:offline-user");
  storage.removeItem("daybook:theme");
}

type Factory = Pick<IDBFactory, "open" | "deleteDatabase">;

const OLD_DB = "daybook-keys";
const STORE = "keys";

function openOldKeys(idb: Factory): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = idb.open(OLD_DB);
    let missing = false;
    request.onupgradeneeded = () => { missing = true; request.transaction!.abort(); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = (event) => {
      event.preventDefault();
      if (missing) resolve(null);
      else reject(request.error);
    };
  });
}

function finished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

async function copyMissing(from: IDBDatabase, to: IDBDatabase): Promise<void> {
  const reading = from.transaction(STORE, "readonly");
  const keys = reading.objectStore(STORE).getAllKeys();
  const values = reading.objectStore(STORE).getAll();
  await finished(reading);
  const writing = to.transaction(STORE, "readwrite");
  const store = writing.objectStore(STORE);
  keys.result.forEach((key, index) => {
    const found = store.count(key);
    found.onsuccess = () => { if (found.result === 0) store.put(values.result[index], key); };
  });
  await finished(writing);
}

export async function moveOldKeys(idb: Factory, openKeys: () => Promise<IDBDatabase>): Promise<void> {
  try {
    const old = await openOldKeys(idb);
    if (!old) return;
    try {
      const current = await openKeys();
      try { await copyMissing(old, current); } finally { current.close(); }
    } finally {
      old.close();
    }
    idb.deleteDatabase(OLD_DB);
  } catch {}
}

export async function forgetOldKeys(idb: Factory, keys: IDBValidKey[]): Promise<void> {
  const old = await openOldKeys(idb);
  if (!old) return;
  try {
    const writing = old.transaction(STORE, "readwrite");
    for (const key of keys) writing.objectStore(STORE).delete(key);
    await finished(writing);
  } finally {
    old.close();
  }
}
