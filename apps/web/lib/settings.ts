import type { RestoreCounts, Settings, ThoughtType } from "./types";

export function createSettingsSaver(options: {
  initial: Settings;
  save(next: Settings): Promise<Settings>;
  apply(next: Settings): void;
  onError(error: Error): void;
}) {
  let current = options.initial;
  let confirmed = options.initial;
  let pending = Promise.resolve();
  let version = 0;
  let suspended = false;
  let locked = false;
  let outstanding = 0;
  return {
    current: () => current,
    version: () => version,
    idle: () => pending,
    isSuspended: () => suspended,
    isLocked: () => locked,
    accept(value: Settings, expectedVersion: number) {
      if (locked || outstanding || version !== expectedVersion) return false;
      current = confirmed = value;
      version++;
      options.apply(value);
      return true;
    },
    lock() { locked = true; version++; },
    unlock() { if (!suspended) { locked = false; version++; } },
    suspend() { locked = suspended = true; version++; },
    beginRecovery() { return suspended ? ++version : version; },
    recover(value: Settings, ticket: number) {
      if (!suspended || version !== ticket) return false;
      current = confirmed = value;
      locked = suspended = false;
      version++;
      options.apply(value);
      return true;
    },
    update(changes: Partial<Settings>, save = options.save) {
      if (locked) return Promise.resolve();
      const next = { ...current, ...changes };
      current = next;
      version++;
      outstanding++;
      options.apply(next);
      pending = pending.then(async () => {
        try {
          if (suspended) return;
          try {
            const saved = await save(next);
            confirmed = saved;
            if (!suspended && current === next) {
              current = saved;
              options.apply(saved);
            }
          } catch (cause) {
            if (suspended || current !== next) return;
            current = confirmed;
            options.apply(confirmed);
            options.onError(cause instanceof Error ? cause : new Error("Request failed."));
          }
        } finally { outstanding--; version++; }
      });
      return pending;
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
