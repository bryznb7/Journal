import type { Settings } from "./types";

export function createSettingsSaver(options: {
  initial: Settings;
  save(next: Settings): Promise<Settings>;
  apply(next: Settings): void;
  onError(error: Error): void;
}): { update(changes: Partial<Settings>): Promise<void>; current(): Settings } {
  let current = options.initial;
  let confirmed = options.initial;
  let pending = Promise.resolve();
  return {
    current: () => current,
    update(changes) {
      const next = { ...current, ...changes };
      current = next;
      options.apply(next);
      pending = pending.then(async () => {
        try {
          const saved = await options.save(next);
          confirmed = saved;
          if (current === next) {
            current = saved;
            options.apply(saved);
          }
        } catch (cause) {
          if (current !== next) return;
          current = confirmed;
          options.apply(confirmed);
          options.onError(cause instanceof Error ? cause : new Error("Request failed."));
        }
      });
      return pending;
    }
  };
}
