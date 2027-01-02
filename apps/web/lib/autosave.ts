export type AutosaveStatus = "Saving" | "Saved securely" | "Save failed" | "Offline" | "Account changed" | "Outdated";

const activeWrites = new Map<string, Promise<void>>();
const leftWrites = new Map<string, Promise<void>>();
const leftWatchers = new Set<() => void>();
let leftEnded = 0;
const LAST_WRITE_WAIT_MS = 10_000;

function takeTurn(key: string) {
  const previous = activeWrites.get(key);
  let release!: () => void;
  const turn = new Promise<void>((resolve) => { release = resolve; });
  activeWrites.set(key, turn);
  return { previous, end() { if (activeWrites.get(key) === turn) activeWrites.delete(key); release(); } };
}

export function writeSettled(key: string, limit = LAST_WRITE_WAIT_MS): Promise<void> {
  const write = activeWrites.get(key);
  if (!write) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, limit);
    void write.then(() => { clearTimeout(timer); resolve(); });
  });
}

function followLeftWrite(key: string) {
  const write = activeWrites.get(key);
  if (!write) return;
  leftWrites.set(key, write);
  void write.then(() => {
    if (leftWrites.get(key) === write) leftWrites.delete(key);
    leftEnded++;
    for (const watcher of [...leftWatchers]) watcher();
  });
}

export const writesLeftBehind = {
  has: (key: string) => leftWrites.has(key),
  ended: () => leftEnded,
  watch(watcher: () => void) { leftWatchers.add(watcher); return () => { leftWatchers.delete(watcher); }; }
};

export const accountChanged = "Your account changed. Reload to continue.";
export function saveFailureMessage(error: unknown): string {
  const failure = error as { code?: unknown; message?: unknown } | null;
  return failure?.code === "storage_full" && typeof failure.message === "string" && failure.message ? failure.message : "Save failed";
}

const unreachable = (e: unknown) => e instanceof TypeError || (e as { code?: unknown } | null)?.code === "timeout" || [502, 503, 504].includes((e as { status?: number } | null)?.status ?? 0);

export function createAutosaver(options: {
  draftKey: string;
  save(value: string): Promise<void>;
  onStatus(status: AutosaveStatus, error?: unknown): void;
  verify?: () => Promise<void>;
  base?: () => string;
  delay?: number;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  setTimer?: (callback: () => void, delay: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}): {
  input(value: string): void;
  flush(): Promise<void>;
  retry(): void;
  restore(): string | null;
  hasPending(): boolean;
  send(): void;
  leave(): void;
  cancel(): void;
} {
  const key = options.draftKey;
  const baseKey = `${key}:base`;
  const storage = options.storage ?? localStorage;
  const verify = options.verify ?? (async () => {});
  const base = options.base ?? (() => "");
  const setTimer = options.setTimer ?? ((callback: () => void, delay: number) => setTimeout(callback, delay));
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let value = storage.getItem(key) ?? "";
  let dirty = storage.getItem(key) !== null;
  let stored = dirty;
  let timer: unknown;
  let cancelled = false;
  let inFlight = false;
  let needsSave = false;
  let offline = false;
  let failures = 0;
  let stopped = false;
  let outdated = false;
  const active = () => !cancelled;
  const stopTimer = () => { if (timer !== undefined) clearTimer(timer); timer = undefined; };
  const purged = () => dirty && stored && !inFlight && storage.getItem(key) === null;

  async function attempt(check: boolean): Promise<void> {
    stopTimer();
    if (!active() || (check && purged()) || stopped) return;
    if (!dirty || inFlight) {
      if (inFlight && dirty) needsSave = true;
      return;
    }
    const savingValue = value;
    inFlight = true;
    needsSave = false;
    const turn = takeTurn(key);
    let verifying = false;
    try {
      if (turn.previous) await turn.previous;
      if (!active()) return;
      if (!offline) options.onStatus("Saving");
      if (check) {
        verifying = true;
        await verify();
        verifying = false;
      }
      await options.save(savingValue);
      const savedOwnDraft = value === savingValue && (!stored || storage.getItem(key) === savingValue);
      if (savedOwnDraft) {
        storage.removeItem(key);
        storage.removeItem(baseKey);
        if (!active()) storage.removeItem(`${key}:created`);
        dirty = false;
      }
      if (!active()) return;
      offline = false;
      failures = 0;
      if (savedOwnDraft) {
        options.onStatus("Saved securely");
      } else if (value === savingValue) {
        dirty = false;
        options.onStatus("Saved securely");
      } else if (stored && storage.getItem(key) !== null) {
        try { storage.setItem(baseKey, base()); } catch {}
      }
    } catch (error) {
      dirty = true;
      if (!active()) return;
      if (verifying && !unreachable(error) && (error as Error | null)?.message === accountChanged) {
        stopped = true;
        stopTimer();
        options.onStatus("Account changed");
      } else if ((error as { code?: unknown } | null)?.code === "client_outdated") {
        stopped = true;
        outdated = true;
        stopTimer();
        options.onStatus("Outdated");
      } else if (unreachable(error) && stored) {
        offline = true;
        failures++;
        options.onStatus("Offline");
        timer = setTimer(() => void attempt(true), Math.min(2000 * 2 ** (failures - 1), 60000));
      } else {
        options.onStatus("Save failed", error);
      }
    } finally {
      turn.end();
      inFlight = false;
      if (active() && !offline && (needsSave || (dirty && value !== savingValue))) void attempt(false);
    }
  }

  async function sendLast(): Promise<void> {
    const last = value;
    const ours = () => !stored || storage.getItem(key) === last;
    const turn = takeTurn(key);
    try {
      if (turn.previous) {
        await turn.previous;
        if (!ours()) return;
        if (stored) try { storage.setItem(baseKey, base()); } catch {}
      }
      if (offline) await verify();
      await options.save(last);
      if (ours()) {
        storage.removeItem(key);
        storage.removeItem(baseKey);
        storage.removeItem(`${key}:created`);
      }
    } catch {} finally {
      turn.end();
    }
  }

  return {
    input(nextValue) {
      if (!active()) return;
      value = nextValue;
      dirty = true;
      try {
        if (storage.getItem(key) === null) storage.setItem(baseKey, base());
        storage.setItem(key, value);
        stored = true;
      } catch {
        stored = false;
      }
      if (!offline && !stopped) options.onStatus("Saving");
      if (inFlight) needsSave = true;
      else { stopTimer(); timer = setTimer(() => { void attempt(false); }, options.delay ?? 700); }
    },
    flush: () => attempt(true),
    retry() {
      if (!active() || !offline || inFlight || stopped) return;
      failures = 0;
      stopTimer();
      void attempt(true);
    },
    restore: () => active() ? storage.getItem(key) : null,
    hasPending: () => active() && !purged() && (dirty || inFlight) && !(outdated && stored),
    send() {
      if (active() && timer !== undefined && !offline && !stopped && !purged()) void attempt(false);
    },
    leave() {
      if (!active()) return;
      const unsent = dirty && !stopped && (timer !== undefined || needsSave) && !(stored && storage.getItem(key) === null);
      const writing = inFlight;
      cancelled = true;
      stopTimer();
      if (unsent) void sendLast();
      if (unsent || writing) followLeftWrite(key);
    },
    cancel() { cancelled = true; stopTimer(); }
  };
}

export function watchReconnect(
  win: Pick<Window, "addEventListener" | "removeEventListener">,
  doc: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">,
  retry: () => void
): () => void {
  const online = () => retry();
  const visible = () => { if (doc.visibilityState === "visible") retry(); };
  win.addEventListener("online", online);
  doc.addEventListener("visibilitychange", visible);
  return () => {
    win.removeEventListener("online", online);
    doc.removeEventListener("visibilitychange", visible);
  };
}
