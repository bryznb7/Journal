import type { AppearanceMode, RestoreCounts, Settings, ThoughtType } from "./types";

export function createSettingsSaver(options: {
  initial: Settings;
  save(next: Settings, appearanceOnly?: boolean): Promise<Settings>;
  apply(next: Settings, appearanceSaving: boolean): void;
  onError(error: Error): void;
  stillSaving?(): AppearanceMode | null;
}) {
  let current = options.initial;
  let confirmed = options.initial;
  let pending = Promise.resolve();
  let version = 0;
  let suspended = false;
  let locked = false;
  let outstanding = 0;
  let queued = 0;
  let appearanceSaving = false;
  let flushed: Settings | null = null;
  let leaving: Promise<void> | null = null;
  const show = (value: Settings, saving: boolean) => {
    current = value;
    appearanceSaving = saving;
    options.apply(value, saving);
  };
  const update = (changes: Partial<Settings>, save: (next: Settings) => Promise<Settings> = (next) => options.save(next)) => {
    if (locked) return Promise.resolve();
    const next = { ...current, ...changes };
    version++;
    outstanding++;
    queued++;
    show(next, appearanceSaving || changes.appearanceMode !== undefined);
    pending = pending.then(async () => {
      try {
        while (leaving) {
          const copy = leaving;
          await copy;
          if (leaving === copy) leaving = null;
        }
        queued--;
        if (suspended) return;
        try {
          confirmed = await save(next);
          if (!suspended && current === next) show(confirmed, false);
        } catch (cause) {
          if (suspended || current !== next) return;
          show(confirmed, false);
          options.onError(cause instanceof Error ? cause : new Error("Request failed."));
        }
      } finally { outstanding--; version++; }
    });
    return pending;
  };
  return {
    current: () => current,
    version: () => version,
    idle: () => pending,
    isSuspended: () => suspended,
    isLocked: () => locked,
    accept(value: Settings, expectedVersion: number) {
      if (locked || outstanding || version !== expectedVersion) return false;
      const unsaved = options.stillSaving?.() ?? null;
      confirmed = value;
      version++;
      show(value, false);
      if (unsaved && unsaved !== value.appearanceMode) {
        void update({ appearanceMode: unsaved }, (next) => options.save(next, true));
      }
      return true;
    },
    lock() { locked = true; version++; },
    unlock() { if (!suspended) { locked = false; version++; } },
    suspend() { locked = suspended = true; version++; },
    beginRecovery() { return suspended ? ++version : version; },
    recover(value: Settings, ticket: number) {
      if (!suspended || version !== ticket) return false;
      confirmed = value;
      locked = suspended = false;
      version++;
      show(value, false);
      return true;
    },
    update,
    flush() {
      if (!queued || suspended || flushed === current) return;
      flushed = current;
      const copy = options.save(current).then((saved) => { confirmed = saved; }, () => {});
      leaving = Promise.all([leaving, copy]).then(() => {});
    }
  };
}

export async function restoreAndReload(
  post: () => Promise<RestoreCounts>,
  onRestored: (counts: RestoreCounts) => void,
  reload: () => Promise<void>,
  onReloadError: (error: Error) => void
): Promise<void> {
  const counts = await post();
  onRestored(counts);
  try { await reload(); }
  catch (cause) { onReloadError(cause instanceof Error ? cause : new Error("Unable to reload settings.")); }
}

export function createTypeRenamer(save: (name: string) => Promise<ThoughtType>) {
  let busy = false;
  return {
    pending: () => busy,
    async rename(name: string): Promise<ThoughtType | null> {
      if (busy) return null;
      busy = true;
      try { return await save(name); }
      finally { busy = false; }
    }
  };
}
