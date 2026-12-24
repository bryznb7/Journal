import type { ThemeMark } from "./theme";
import type { RestoreCounts, Settings, ThoughtType } from "./types";

export function createSettingsSaver(options: {
  initial: Settings;
  save(next: Settings, appearanceOnly?: boolean): Promise<Settings>;
  apply(next: Settings, savingSince: number | null): void;
  onError(error: Error): void;
  stillSaving?(): ThemeMark | null;
  now?(): number;
  stillOpen?(): Promise<void>;
}) {
  const now = options.now ?? Date.now;
  const stillOpen = options.stillOpen ?? (() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
  let current = options.initial;
  let confirmed = options.initial;
  let pending = Promise.resolve();
  let version = 0;
  let suspended = false;
  let locked = false;
  let outstanding = 0;
  let queued = 0;
  let savingSince: number | null = null;
  let markInherited = false;
  let birthDateChanged = false;
  let flushed: Settings | null = null;
  let leaveCopy: Promise<void> | null = null;
  const show = (value: Settings, since: number | null) => {
    current = value;
    savingSince = since;
    options.apply(value, since);
  };
  const settle = (value: Settings, since: number | null) => {
    birthDateChanged = false;
    show(value, since);
  };
  const enqueue = (changes: Partial<Settings>, chosenAt: number, save?: (next: Settings) => Promise<Settings>) => {
    if (locked) return Promise.resolve();
    const next = { ...current, ...changes };
    if (changes.birthDate !== undefined) birthDateChanged = true;
    const appearanceOnly = !birthDateChanged;
    version++;
    outstanding++;
    queued++;
    show(next, changes.appearanceMode === undefined ? savingSince : chosenAt);
    pending = pending.then(async () => {
      try {
        while (leaveCopy) {
          const copy = leaveCopy;
          await copy;
          if (leaveCopy === copy) leaveCopy = null;
        }
        queued--;
        if (suspended) return;
        try {
          confirmed = await (save ? save(next) : options.save(next, appearanceOnly));
          if (!suspended && current === next) settle(confirmed, markInherited ? savingSince : null);
        } catch (cause) {
          await stillOpen();
          if (suspended || current !== next) return;
          settle(confirmed, null);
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
      const mark = options.stillSaving?.() ?? null;
      markInherited = mark !== null;
      confirmed = value;
      version++;
      settle(value, mark?.at ?? null);
      if (mark && mark.appearanceMode !== value.appearanceMode) void enqueue({ appearanceMode: mark.appearanceMode }, mark.at);
      return true;
    },
    lock() { locked = true; version++; },
    unlock() { if (!suspended) { locked = false; version++; } },
    suspend() { locked = suspended = true; version++; },
    beginRecovery() { return suspended ? ++version : version; },
    recover(value: Settings, ticket: number) {
      if (!suspended || version !== ticket) return false;
      confirmed = value;
      locked = suspended = markInherited = false;
      version++;
      settle(value, null);
      return true;
    },
    update: (changes: Partial<Settings>, save?: (next: Settings) => Promise<Settings>) => enqueue(changes, now(), save),
    flush() {
      if (!queued || suspended || flushed === current) return;
      const sending = current;
      flushed = sending;
      const copy = options.save(sending, !birthDateChanged).then(
        (saved) => { confirmed = saved; },
        () => { if (flushed === sending) flushed = null; }
      );
      leaveCopy = Promise.all([leaveCopy, copy]).then(() => {});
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
