export type AutosaveStatus = "Saving" | "Saved securely" | "Save failed";

const activeWrites = new Map<string, Promise<void>>();

export function createAutosaver(options: {
  draftKey: string;
  save(value: string): Promise<void>;
  onStatus(status: AutosaveStatus): void;
  delay?: number;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  setTimer?: (callback: () => void, delay: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}): {
  input(value: string): void;
  flush(): Promise<void>;
  restore(): string | null;
  hasPending(): boolean;
  cancel(): void;
} {
  const storage = options.storage ?? sessionStorage;
  const setTimer = options.setTimer ?? ((callback: () => void, delay: number) => setTimeout(callback, delay));
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let value = storage.getItem(options.draftKey) ?? "";
  let dirty = storage.getItem(options.draftKey) !== null;
  let timer: unknown;
  let cancelled = false;
  let inFlight = false;
  let needsSave = false;
  const active = () => !cancelled;
  const stopTimer = () => { if (timer !== undefined) clearTimer(timer); timer = undefined; };

  async function flush(): Promise<void> {
    stopTimer();
    if (!active()) return;
    if (!dirty || inFlight) {
      if (inFlight && dirty) needsSave = true;
      return;
    }
    const savingValue = value;
    inFlight = true;
    needsSave = false;
    const previous = activeWrites.get(options.draftKey);
    let release!: () => void;
    const turn = new Promise<void>((resolve) => { release = resolve; });
    activeWrites.set(options.draftKey, turn);
    try {
      if (previous) await previous;
      if (!active()) return;
      options.onStatus("Saving");
      await options.save(savingValue);
      if (!active()) return;
      if (value === savingValue && storage.getItem(options.draftKey) === savingValue) {
        storage.removeItem(options.draftKey);
        dirty = false;
        options.onStatus("Saved securely");
      }
    } catch {
      dirty = true;
      if (active()) options.onStatus("Save failed");
    } finally {
      if (activeWrites.get(options.draftKey) === turn) activeWrites.delete(options.draftKey);
      release();
      inFlight = false;
      if (active() && (needsSave || (dirty && value !== savingValue))) void flush();
    }
  }

  return {
    input(nextValue) {
      if (!active()) return;
      value = nextValue;
      dirty = true;
      storage.setItem(options.draftKey, value);
      options.onStatus("Saving");
      if (inFlight) needsSave = true;
      else { stopTimer(); timer = setTimer(() => { void flush(); }, options.delay ?? 700); }
    },
    flush,
    restore: () => active() ? storage.getItem(options.draftKey) : null,
    hasPending: () => active() && (dirty || inFlight),
    cancel() { cancelled = true; stopTimer(); }
  };
}
