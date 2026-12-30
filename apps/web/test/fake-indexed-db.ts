type Request = {
  result?: unknown;
  error?: Error;
  transaction?: { abort(): void };
  onsuccess?: () => void;
  onerror?: (event: { preventDefault(): void }) => void;
  onupgradeneeded?: () => void;
};
type Stored = { stores: Map<string, Map<IDBValidKey, unknown>>; open: number; closed: (() => void)[] };

export function fakeIndexedDb(initial: Record<string, [IDBValidKey, unknown][]> = {}) {
  const databases = new Map<string, Stored>();
  const log: string[] = [];
  const broken = new Set<string>();
  for (const [name, entries] of Object.entries(initial)) databases.set(name, { stores: new Map([["keys", new Map(entries)]]), open: 0, closed: [] });

  function connect(name: string, stored: Stored) {
    stored.open++;
    return {
      objectStoreNames: { contains: (store: string) => stored.stores.has(store) },
      createObjectStore: (store: string) => { stored.stores.set(store, new Map()); },
      close: () => { stored.open--; if (stored.open === 0) stored.closed.splice(0).forEach((done) => done()); },
      transaction(storeName: string) {
        const values = stored.stores.get(storeName);
        if (!values) throw new Error("NotFoundError");
        const transaction = { oncomplete: undefined as undefined | (() => void), onabort: undefined as undefined | (() => void), error: null as Error | null, objectStore: () => store };
        const written = new Map<IDBValidKey, unknown>();
        const undo = () => { for (const [key, before] of written) { if (before === undefined) values.delete(key); else values.set(key, before); } };
        const write = (key: IDBValidKey) => { if (!written.has(key)) written.set(key, values.get(key)); };
        let pending = 0;
        const settle = () => { if (pending === 0) setTimeout(() => { if (pending > 0) return; if (transaction.error) undo(); (transaction.error ? transaction.onabort : transaction.oncomplete)?.(); }); };
        const ask = (step: string, work: () => unknown, key?: IDBValidKey) => {
          const request: Request = {};
          pending++;
          setTimeout(() => {
            log.push(`${name} ${step}`);
            if (broken.has(`${name} ${step}`) || broken.has(`${name} ${step} ${String(key)}`)) {
              request.error = transaction.error = new Error(`${step} failed`);
              request.onerror?.({ preventDefault() {} });
            } else {
              request.result = work();
              request.onsuccess?.();
            }
            pending--;
            settle();
          });
          return request;
        };
        const store = {
          get: (key: IDBValidKey) => ask("get", () => values.get(key)),
          count: (key: IDBValidKey) => ask("count", () => (values.has(key) ? 1 : 0)),
          getAll: () => ask("getAll", () => [...values.values()]),
          getAllKeys: () => ask("getAllKeys", () => [...values.keys()]),
          put: (value: unknown, key: IDBValidKey) => ask("put", () => { write(key); values.set(key, value); }, key),
          delete: (key: IDBValidKey) => ask("delete", () => { write(key); values.delete(key); })
        };
        settle();
        return transaction;
      }
    };
  }

  const factory = {
    open(name: string) {
      const request: Request = {};
      setTimeout(() => {
        if (broken.has(`${name} open`)) { request.error = new Error("open failed"); request.onerror?.({ preventDefault() {} }); return; }
        const existing = databases.get(name);
        if (existing) { request.result = connect(name, existing); request.onsuccess?.(); return; }
        const created: Stored = { stores: new Map(), open: 0, closed: [] };
        databases.set(name, created);
        let aborted = false;
        request.transaction = { abort: () => { aborted = true; } };
        request.result = connect(name, created);
        request.onupgradeneeded?.();
        if (aborted) { databases.delete(name); request.error = new Error("AbortError"); request.onerror?.({ preventDefault() {} }); }
        else { log.push(`${name} created`); request.onsuccess?.(); }
      });
      return request;
    },
    deleteDatabase(name: string) {
      const request: Request = {};
      setTimeout(() => {
        const done = () => { databases.delete(name); log.push(`${name} deleted`); request.onsuccess?.(); };
        const stored = databases.get(name);
        if (stored && stored.open > 0) stored.closed.push(done);
        else done();
      });
      return request;
    }
  };
  return {
    idb: factory as unknown as Pick<IDBFactory, "open" | "deleteDatabase">,
    log,
    broken,
    names: () => [...databases.keys()].sort(),
    entries: (name: string) => Object.fromEntries([...(databases.get(name)?.stores.get("keys") ?? [])].map(([key, value]) => [String(key), value]))
  };
}

export const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
