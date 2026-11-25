"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createAutosaver, watchReconnect, type AutosaveStatus } from "../../lib/autosave";
import { adoptSessionDraft } from "../../lib/drafts";

type Extra = { base(): string; verify(): Promise<void> };

export function useAutosave(draftKey: string, save: (value: string) => Promise<void>, onStatus: (status: AutosaveStatus, error?: unknown) => void, extra: Extra) {
  const callbacks = useRef({ key: draftKey, save, onStatus, extra });
  const [active, setActive] = useState<{ key: string; saver: ReturnType<typeof createAutosaver> } | null>(null);
  // Runs after every render and before the effect below. A new key gets a new object, so a saver for the previous
  // key keeps its own callbacks; the same key updates the object its saver already holds.
  useLayoutEffect(() => {
    if (callbacks.current.key !== draftKey) callbacks.current = { key: draftKey, save, onStatus, extra };
    else { callbacks.current.save = save; callbacks.current.onStatus = onStatus; callbacks.current.extra = extra; }
  });

  useEffect(() => {
    const current = callbacks.current;
    // Drafts written before the move to localStorage still live in this tab's sessionStorage.
    try { adoptSessionDraft(draftKey, sessionStorage, localStorage); } catch {}
    const saver = createAutosaver({
      draftKey,
      storage: localStorage,
      save: (value) => current.save(value),
      onStatus: (status, error) => current.onStatus(status, error),
      base: () => current.extra.base(),
      verify: () => current.extra.verify()
    });
    const stop = watchReconnect(window, document, () => saver.retry());
    setActive({ key: draftKey, saver });
    return () => { stop(); saver.cancel(); };
  }, [draftKey]);

  return active?.key === draftKey ? active.saver : null;
}
